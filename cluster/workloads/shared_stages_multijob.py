"""Several jobs share shuffle stages, including skipped stages and job groups.

Knobs: --rows --groups --sleep.
"""

from _common import pause, parser, session, summary

args = parser("shared_stages_multijob", rows=3000, groups=13, sleep=0.0).parse_args()
spark = session("shared_stages_multijob")
sc = spark.sparkContext
shared = (
    sc.parallelize(range(args.rows), 4)
    .map(lambda value: (value % args.groups, value))
    .reduceByKey(lambda left, right: left + right, 3)
)

sc.setJobGroup("grp-A", "first pass over the shared shuffle")
first = shared.count()
sc.setJobGroup("grp-B", "second pass reuses the shuffle output")
second = shared.collect()
sc.setJobGroup("grp-C", "shared map stage plus a new result stage")
third = (
    shared.map(lambda pair: (pair[0] % 3, pair[1]))
    .reduceByKey(lambda left, right: left + right)
    .collect()
)
sc.setJobGroup("grp-D", "indeterminate and unordered lineage")
fourth = (
    sc.parallelize(range(100), 4)
    .repartition(3)
    .map(lambda value: (value % 4, value))
    .groupByKey()
    .mapValues(len)
    .collect()
)
sc.setJobGroup("", "")
pause(args.sleep)

summary(spark, first=first, second=len(second), third=len(third), fourth=len(fourth))
spark.stop()
