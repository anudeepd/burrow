"""Spark Connect API mode on YARN.

Sets `spark.api.mode=connect` on the builder (the submitted config alone is not visible to
`SparkSession.builder`). Spark starts its Connect server in the YARN driver and records the session and
operations in the new 4.3 REST resources. The pause leaves the app running long enough to inspect them.
"""
import json
import time

from pyspark.sql import SparkSession

from _common import parser

args = parser("connect_demo", rows=2000, sleep=30).parse_args()

spark = (
    SparkSession.builder.appName("connect_demo")
    .master("yarn")
    .config("spark.api.mode", "connect")
    .getOrCreate()
)

numbers = spark.range(args.rows).selectExpr("id", "id % 7 AS bucket", "id * 3 AS scaled")
numbers.createOrReplaceTempView("connect_numbers")
rows = (
    spark.sql(
        "SELECT bucket, COUNT(*) AS count, SUM(scaled) AS total "
        "FROM connect_numbers GROUP BY bucket ORDER BY bucket"
    )
    .collect()
)
print("BURROW_SUMMARY " + json.dumps({"workload": "connect_demo", "groups": len(rows)}), flush=True)
time.sleep(args.sleep)
spark.stop()
