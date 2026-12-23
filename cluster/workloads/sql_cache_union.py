"""SQL cache, union, rollup and an exists subquery, with cached RDD storage entries.

Knobs: --rows --sleep.
"""

from pyspark.sql import functions as F

from _common import pause, parser, session, summary

args = parser("sql_cache_union", rows=50000, sleep=0.0).parse_args()
spark = session("sql_cache_union")
df = spark.range(args.rows).select(
    (F.col("id") % 100).alias("k"), (F.col("id") * 3).alias("v")
)
df.createOrReplaceTempView("t")

spark.sql("CACHE TABLE tc AS SELECT k, sum(v) AS s FROM t GROUP BY k")
cached_rows = spark.sql("SELECT * FROM tc WHERE k < 5").collect()
union_rows = spark.sql(
    "SELECT k, s FROM tc WHERE k < 3 UNION ALL SELECT k, s FROM tc WHERE k > 96"
).count()
rollup_rows = spark.sql("SELECT k, sum(s) FROM tc GROUP BY ROLLUP(k)").count()
exists_rows = spark.sql(
    "SELECT * FROM tc a WHERE EXISTS (SELECT 1 FROM t b WHERE b.k = a.k AND b.v > 149990)"
).collect()
df.cache().count()
pause(args.sleep)

summary(
    spark,
    cached=len(cached_rows),
    unionRows=union_rows,
    rollupRows=rollup_rows,
    existsRows=len(exists_rows),
)
spark.stop()
