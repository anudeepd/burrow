"""Deep RDD lineage with repeated distinct shuffles and branch unions.

Knobs: --rows --iterations --sleep.
"""

from _common import pause, parser, session, summary

args = parser("big_dag", rows=400, iterations=12, sleep=0.0).parse_args()
spark = session("big_dag")
sc = spark.sparkContext

rdd = sc.parallelize(range(args.rows), 2).map(lambda value: (value % 10, value))
branches = []
for i in range(args.iterations):
    rdd = rdd.reduceByKey(lambda left, right: left + right, 2 + (i % 7)).mapValues(
        lambda value: value + 1
    )
    if i % 4 == 3:
        branches.append(rdd.map(lambda pair: (pair[0], -pair[1])))

out = rdd
for branch in branches:
    out = out.union(branch)
result = out.reduceByKey(lambda left, right: left + right, 3).sortByKey().collect()
pause(args.sleep)
summary(spark, iterations=args.iterations, rows=len(result))
spark.stop()
