"""Barrier stages plus nested and hostile operation scopes for the RDD DAG parser.

Knobs: --sleep.
"""

import json

from _common import pause, parser, session, summary

args = parser("barrier_scopes", sleep=0.0).parse_args()
spark = session("barrier_scopes")
sc = spark.sparkContext

barrier_total = (
    sc.parallelize(range(10), 2)
    .barrier()
    .mapPartitions(lambda items: [sum(items)])
    .collect()
)

scope = {
    "id": "9001",
    "name": 'outer "q" <b>bold</b> & amp; back\\slash \n newline é–✓',
    "parent": {"id": "9000", "name": "grandparent"},
}
sc.setLocalProperty("spark.rdd.scope", json.dumps(scope))
sc.setLocalProperty("spark.rdd.scope.noOverride", "true")
sc._jsc.setCallSite("site <x> & \"y\" 'z' [5]\\n é")
items = sc._jvm.java.util.ArrayList()
for i in range(20):
    items.add(i)
hostile = sc._jsc.parallelize(items, 2)
hostile.setName('name "with" <i>html</i> & [7] \\ back\nnl é–✓')
hostile_rows = hostile.count()
sc.setLocalProperty("spark.rdd.scope", None)
sc.setLocalProperty("spark.rdd.scope.noOverride", None)
sc._jsc.setCallSite(None)

sc.setLocalProperty(
    "spark.rdd.scope", json.dumps({"id": "9002", "name": "shared <scope>"})
)
sc.setLocalProperty("spark.rdd.scope.noOverride", "true")
shared_rows = (
    sc.parallelize(range(50), 2)
    .map(lambda value: (value % 3, value))
    .reduceByKey(lambda left, right: left + right, 2)
    .collect()
)
sc.setLocalProperty("spark.rdd.scope", None)
sc.setLocalProperty("spark.rdd.scope.noOverride", None)
pause(args.sleep)

summary(
    spark,
    barrierParts=len(barrier_total),
    hostileRows=hostile_rows,
    sharedGroups=len(shared_rows),
)
spark.stop()
