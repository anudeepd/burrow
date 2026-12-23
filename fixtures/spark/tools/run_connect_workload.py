#!/usr/bin/env python
"""Capture a live Spark Connect workload and its 4.3 Connect REST resources.

    .venv/bin/python fixtures/spark/tools/run_connect_workload.py

The local Spark Connect server is started in-process by PySpark. The client session remains open while
the final snapshot is written, so the sessions/operations endpoints are populated.
"""

from __future__ import annotations

import argparse
import hashlib
import os
import shutil
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
SPARK_DIR = os.path.dirname(HERE)
REPO = os.path.dirname(os.path.dirname(SPARK_DIR))
sys.path.insert(0, HERE)

from sparkcap import Capture, _now_iso  # noqa: E402

EVENTLOG_ROOT = "/tmp/burrow-spark-eventlogs"


def java_version(java_home: str) -> str:
    out = subprocess.run(
        [os.path.join(java_home, "bin", "java"), "-version"],
        capture_output=True,
        text=True,
        check=False,
    )
    return (out.stderr or out.stdout).splitlines()[0]


def load_workload(name: str):
    import importlib.util

    path = os.path.join(SPARK_DIR, "workloads", name.replace("-", "_") + ".py")
    spec = importlib.util.spec_from_file_location(
        "workload_" + name.replace("-", "_"), path
    )
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod, path


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("workload", nargs="?", default="spark-connect")
    ap.add_argument("--port", type=int, default=4140, help="Spark UI port")
    ap.add_argument("--driver-memory", default="1g")
    ap.add_argument("--out-root", default=None)
    args = ap.parse_args()

    java_home = os.environ.get("JAVA_HOME") or os.path.join(REPO, ".cluster", "jdk17")
    os.environ["JAVA_HOME"] = java_home
    os.environ["PATH"] = (
        os.path.join(java_home, "bin") + os.pathsep + os.environ["PATH"]
    )
    os.environ["PYSPARK_PYTHON"] = sys.executable
    os.environ["PYSPARK_DRIVER_PYTHON"] = sys.executable
    os.environ["SPARK_LOCAL_IP"] = "127.0.0.1"
    os.environ["PYSPARK_SUBMIT_ARGS"] = (
        f"--driver-memory {args.driver_memory} pyspark-shell"
    )
    os.environ.pop("SPARK_HOME", None)
    os.environ.pop("SPARK_REMOTE", None)

    import pyspark
    from pyspark.sql import SparkSession

    ver = pyspark.__version__
    if ver.split(".", 1)[0] != "4":
        raise SystemExit(
            f"Spark Connect capture needs Spark 4.x; this interpreter has {ver}"
        )

    mod, wl_path = load_workload(args.workload)
    out_root = args.out_root or os.path.join(SPARK_DIR, ver)
    out = os.path.join(out_root, args.workload)
    if os.path.isdir(out):
        shutil.rmtree(out)
    os.makedirs(out)

    eventlog = os.path.join(EVENTLOG_ROOT, ver)
    os.makedirs(eventlog, exist_ok=True)
    localdir = f"/tmp/burrow-spark-local/{ver}/{args.workload}"
    shutil.rmtree(localdir, ignore_errors=True)
    os.makedirs(localdir)

    conf = {
        "spark.app.name": f"burrow-{args.workload}",
        "spark.ui.port": str(args.port),
        "spark.ui.enabled": "true",
        "spark.driver.bindAddress": "127.0.0.1",
        "spark.driver.host": "127.0.0.1",
        "spark.eventLog.enabled": "true",
        "spark.eventLog.dir": "file://" + eventlog,
        "spark.local.dir": localdir,
        "spark.sql.shuffle.partitions": "4",
        "spark.default.parallelism": "2",
    }
    conf.update(getattr(mod, "CONF", {}))

    master = getattr(mod, "MASTER", "local[2]")
    builder = SparkSession.builder.remote(master)
    for key, value in conf.items():
        builder = builder.config(key, value)

    started = _now_iso()
    spark = builder.getOrCreate()
    meta = {
        "sparkVersion": ver,
        "javaVersion": java_version(java_home),
        "pythonVersion": sys.version.split()[0],
        "workload": args.workload,
        "workloadSource": os.path.relpath(wl_path, REPO),
        "workloadSourceSha256": hashlib.sha256(open(wl_path, "rb").read()).hexdigest()[
            :16
        ],
        "master": master,
        "conf": conf,
        "uiBase": f"http://127.0.0.1:{args.port}",
        "eventLogDir": eventlog,
        "startedAt": started,
    }
    cap = Capture(out, f"http://127.0.0.1:{args.port}", meta)
    err = None
    try:
        cap.discover_app()
        mod.run(spark, cap)
        time.sleep(0.5)
        cap.snapshot("final", **getattr(mod, "SNAPSHOT", {}))
    except BaseException as exc:  # keep the partial manifest for diagnosis
        err = repr(exc)
        raise
    finally:
        extra = {"finishedAt": _now_iso()}
        if err:
            extra["error"] = err
        cap.write_manifest(extra)
        spark.stop()
    print(f"[{ver}] {args.workload}: {len(cap.files)} files -> {out}")


if __name__ == "__main__":
    main()
