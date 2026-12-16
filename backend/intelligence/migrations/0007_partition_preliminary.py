from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("intelligence", "0006_dashboarduser"),
    ]

    operations = [
        migrations.AddField(
            model_name="partition",
            name="preliminary",
            field=models.BooleanField(default=False),
        ),
    ]
