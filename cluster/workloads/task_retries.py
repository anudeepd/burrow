"""Tasks that fail twice and succeed on retry, leaving failed task attempts in Spark's REST data.

Knobs: --rows --partitions --sleep.
"""

from pyspark import TaskContext

from _common import pause, parser, session, summary

args = parser("task_retries", rows=400, partitions=4, sleep=0.0).parse_args()
spark = session("task_retries", {"spark.task.maxFailures": "4"})
sc = spark.sparkContext


def flaky(values):
    context = TaskContext.get()
    if context.partitionId() in (1, 3) and context.attemptNumber() < 2:
        raise RuntimeError(
            f"induced failure partition={context.partitionId()} attempt={context.attemptNumber()}"
        )
    return values


sc.setJobDescription("flaky tasks, retried twice")
groups = (
    sc.parallelize(range(args.rows), args.partitions)
    .mapPartitions(flaky)
    .map(lambda value: (value % 7, value))
    .reduceByKey(lambda left, right: left + right)
    .collect()
)
sc.setJobDescription(None)
pause(args.sleep)
summary(spark, groups=len(groups))
spark.stop()
