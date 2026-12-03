"""Read authorized GSC BigQuery exports in pages, retaining atomic local partitions."""

import json
import os
import re
import tempfile
import uuid
from itertools import batched

from django.db import transaction
from django.db.models import F

from . import providers
from .models import Fact, Partition, Property


def query(dataset, headers, sql, params, location, stats):
    project = dataset.split(".")[0]
    url = f"https://bigquery.googleapis.com/bigquery/v2/projects/{project}/queries"
    body = {
        "query": sql,
        "useLegacySql": False,
        "location": location,
        "parameterMode": "NAMED",
        "maxResults": 5000,
        "requestId": str(uuid.uuid4()),
        "timeoutMs": 20000,
        "jobTimeoutMs": "300000",
        "queryParameters": [
            {
                "name": name,
                "parameterType": {"type": kind},
                "parameterValue": {"value": str(value)},
            }
            for name, (kind, value) in params.items()
        ],
    }
    if os.getenv("BIGQUERY_MAX_BYTES_BILLED"):
        body["maximumBytesBilled"] = os.environ["BIGQUERY_MAX_BYTES_BILLED"]
    page = providers.fetch("POST", url, headers=headers, json=body, timeout=45)
    while True:
        if page.get("errors"):
            raise providers.SourceError("BigQuery reported a query error.")
        if page.get("jobComplete"):
            for row in page.get("rows", []):
                yield [c["v"] for c in row["f"]]
            if not page.get("pageToken"):
                stats["bytes_processed"] += int(page.get("totalBytesProcessed", 0))
                return
        ref = page["jobReference"]
        args = {
            "location": ref.get("location", location),
            "maxResults": 5000,
            "timeoutMs": 20000,
        }
        if page.get("pageToken"):
            args["pageToken"] = page["pageToken"]
        page = providers.fetch(
            "GET", url + "/" + ref["jobId"], headers=headers, params=args, timeout=45
        )


def import_day(job, dataset, headers, day, kind):
    from .tasks import check_lease

    if not re.fullmatch(
        r"[a-z][a-z0-9-]{4,61}[a-z0-9]\.[A-Za-z_][A-Za-z0-9_]*", dataset
    ):
        raise providers.SourceError("Invalid BigQuery project.dataset configuration.")
    params = {"day": ("DATE", day)}
    location = os.getenv(f"BIGQUERY_LOCATION_{job.prop_id}", "US")
    stats = {
        "connector": "BigQuery",
        "bytes_processed": 0,
        "privacy_filtered_detail": True,
    }

    def rows(sql, arguments):
        return query(dataset, headers, sql, arguments, location, stats)

    exported = list(
        rows(
            f"SELECT DISTINCT namespace FROM `{dataset}.ExportLog` WHERE data_date=@day AND agenda='SEARCHDATA'",
            params,
        )
    )
    if not {"searchdata_site_impression", "searchdata_url_impression"}.issubset(
        {str(r[0]).lower() for r in exported}
    ):
        return False
    params.update(site=("STRING", job.prop.site), kind=("STRING", kind))
    with tempfile.TemporaryFile(mode="w+") as spool:
        for detail, table, pos in [
            (False, "searchdata_site_impression", "sum_top_position"),
            (True, "searchdata_url_impression", "sum_position"),
        ]:
            dims = "country,device,query,url" if detail else "country,device"
            privacy = (
                "AND NOT is_anonymized_query AND COALESCE(query,'')!=''"
                if detail
                else ""
            )
            sql = f"SELECT {dims}, SUM(clicks),SUM(impressions),SUM({pos})+SUM(impressions) FROM `{dataset}.{table}` WHERE data_date=@day AND site_url=@site AND LOWER(search_type)=@kind {privacy} GROUP BY {dims}"
            for row in rows(sql, params):
                obj = {
                    "country": row[0].lower(),
                    "device": row[1].lower(),
                    "detail": detail,
                    "clicks": int(row[-3]),
                    "impressions": int(row[-2]),
                    "position_sum": float(row[-1] or 0),
                }
                if detail:
                    obj.update(keyword=row[2], page=row[3])
                spool.write(json.dumps(obj) + "\n")
        spool.seek(0)
        with transaction.atomic():
            check_lease(job)
            part, _ = Partition.objects.update_or_create(
                prop=job.prop,
                day=day,
                search_type=kind,
                defaults={"truncated": False, "source": stats},
            )
            Fact.objects.filter(partition=part).delete()
            for group in batched(
                (Fact(partition=part, **json.loads(line)) for line in spool), 1000
            ):
                Fact.objects.bulk_create(group, batch_size=1000)
            Property.objects.filter(pk=job.prop_id).update(
                generation=F("generation") + 1
            )
    return True
