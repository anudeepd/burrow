"""Spark Connect session and operation workload.

The runner keeps the client session alive while capturing, so the Spark 4.3 Connect REST resources
(`connect/sessions`, `connect/operations`) contain real entries rather than empty lists.
"""

from __future__ import annotations

MASTER = "local[2]"
CONF = {
    "spark.ui.showConsoleProgress": "false",
    "spark.sql.shuffle.partitions": "4",
}
SNAPSHOT = {"env": True, "connect": True}


def run(spark, cap):
    df = spark.range(0, 128).selectExpr("id", "id % 7 AS bucket", "id * 3 AS scaled")
    df.createOrReplaceTempView("connect_numbers")
    spark.sql(
        "SELECT bucket, COUNT(*) AS count, SUM(scaled) AS total "
        "FROM connect_numbers GROUP BY bucket ORDER BY bucket"
    ).collect()
    df.groupBy("bucket").count().orderBy("bucket").collect()
    df.selectExpr("bucket").distinct().orderBy("bucket").collect()
    cap.snapshot("live", env=True, connect=True)
