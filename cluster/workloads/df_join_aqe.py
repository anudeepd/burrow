"""DataFrame join and aggregation under AQE, with a reused exchange and skipped stages.

Knobs: --rows --customers --sleep.
"""

from pyspark.sql import functions as F

from _common import pause, parser, session, summary

args = parser("df_join_aqe", rows=200000, customers=1000, sleep=0.0).parse_args()
spark = session(
    "df_join_aqe",
    {
        "spark.sql.adaptive.enabled": "true",
        "spark.sql.autoBroadcastJoinThreshold": "-1",
        "spark.sql.adaptive.coalescePartitions.initialPartitionNum": "8",
    },
)

orders = spark.range(args.rows).select(
    (F.col("id") % args.customers).alias("cust"),
    (F.col("id") % 7).alias("p"),
    (F.rand(1) * 100).alias("amt"),
)
customers = spark.range(args.customers).select(
    F.col("id").alias("cust"),
    F.concat(F.lit("c"), F.col("id")).alias("name"),
)

spark.sparkContext.setJobDescription("join, groupBy and orderBy")
joined_rows = (
    orders.join(customers, "cust")
    .groupBy("name")
    .agg(F.sum("amt").alias("total"), F.count("*").alias("n"))
    .orderBy(F.desc("total"))
    .collect()
)
pause(args.sleep)

spark.sparkContext.setJobDescription("self-join of a shared aggregate")
agg = orders.groupBy("cust").count()
self_join_rows = agg.join(agg.withColumnRenamed("count", "c2"), "cust").count()
spark.sparkContext.setJobDescription(None)

summary(spark, groups=len(joined_rows), selfJoins=self_join_rows)
spark.stop()
