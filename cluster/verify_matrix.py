#!/usr/bin/env python3
"""Run one live YARN workload for every Spark tracking surface.

    BURROW_SPARK_PYTHON=.venv/bin/python .venv/bin/python cluster/verify_matrix.py

The cluster must already be up. The script submits workloads sequentially, waits for each terminal state, reads the
finished application through the Spark History Server, and writes a local JSON report under `.cluster/`.
Use a different PySpark runtime by starting the cluster with `BURROW_SPARK_PYTHON`.
"""

from __future__ import annotations

import argparse
import base64
import importlib.util
import json
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent


def load_cluster():
    spec = importlib.util.spec_from_file_location("burrow_cluster", HERE / "cluster.py")
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


def json_get(url: str) -> tuple[int, object | None, str]:
    request = urllib.request.Request(url, headers={"Cache-Control": "no-cache"})
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            body = response.read()
            try:
                return response.status, json.loads(body), ""
            except json.JSONDecodeError:
                return response.status, None, body[:300].decode("utf-8", "replace")
    except urllib.error.HTTPError as error:
        body = error.read()
        return error.code, None, body[:300].decode("utf-8", "replace")
    except Exception as error:  # noqa: BLE001
        return 0, None, repr(error)


def wait_history(base: str, app_id: str, timeout: int = 60) -> tuple[str, dict]:
    deadline = time.monotonic() + timeout
    last = ""
    while time.monotonic() < deadline:
        status, body, detail = json_get(f"{base}/api/v1/applications/{app_id}")
        if status == 200 and isinstance(body, dict):
            attempts = body.get("attempts") or []
            attempt = attempts[0].get("attemptId") if attempts else None
            return (f"/{attempt}" if attempt else ""), body
        last = f"{status} {detail}"
        time.sleep(1)
    raise RuntimeError(f"Spark History Server did not load {app_id}: {last}")


def wait_json(url: str, expected: type, timeout: int = 30) -> object:
    deadline = time.monotonic() + timeout
    last = ""
    while time.monotonic() < deadline:
        status, body, detail = json_get(url)
        if status == 200 and isinstance(body, expected):
            return body
        last = f"{status} {detail}"
        time.sleep(1)
    raise RuntimeError(f"{url}: HTTP {last}")


def check_common(base: str, app_id: str) -> dict:
    attempt_seg, app_doc = wait_history(base, app_id)
    app_base = f"{base}/api/v1/applications/{app_id}{attempt_seg}"
    checks: dict[str, object] = {"attempt": attempt_seg.lstrip("/") or None}
    for name, path, expected in [
        ("jobs", "/jobs", list),
        ("stages", "/stages", list),
        ("executors", "/executors", list),
        ("environment", "/environment", dict),
        ("sql", "/sql", list),
        ("storage", "/storage/rdd", list),
    ]:
        body = wait_json(f"{app_base}{path}", expected)
        checks[name] = len(body) if isinstance(body, list) else "object"

    jobs = wait_json(f"{app_base}/jobs", list)
    if isinstance(jobs, list) and jobs:
        job_id = jobs[0]["jobId"]
        wait_json(f"{app_base}/jobs/{job_id}", dict)
        checks["jobDetail"] = job_id

    stages = wait_json(f"{app_base}/stages", list)
    if isinstance(stages, list) and stages:
        stage = stages[0]
        stage_id = stage["stageId"]
        stage_attempt = stage["attemptId"]
        status, body, detail = json_get(
            f"{app_base}/stages/{stage_id}/{stage_attempt}/taskList?offset=0&length=20"
        )
        if status not in (200, 404):
            raise RuntimeError(f"{app_id} task list: HTTP {status} {detail}")
        checks["stageDetail"] = f"{stage_id}/{stage_attempt}"

    checks["historyAppName"] = app_doc.get("name")
    return checks


def check_live_streaming(rm: str, app_id: str, timeout: int = 60) -> dict:
    deadline = time.monotonic() + timeout
    app_base = f"{rm}/proxy/{app_id}/api/v1/applications/{app_id}"
    last = ""
    while time.monotonic() < deadline:
        status, statistics, detail = json_get(f"{app_base}/streaming/statistics")
        if status == 200 and isinstance(statistics, dict):
            status, batches, detail = json_get(f"{app_base}/streaming/batches")
            if status != 200 or not isinstance(batches, list):
                raise RuntimeError(
                    f"{app_id} live streaming batches: HTTP {status} {detail}"
                )
            return {"statistics": "object", "batches": len(batches)}
        last = f"{status} {detail}"
        time.sleep(1)
    raise RuntimeError(f"{app_id} live streaming statistics did not appear: {last}")


def check_connect(base: str, app_id: str) -> dict:
    attempt_seg, _ = wait_history(base, app_id)
    app_base = f"{base}/api/v1/applications/{app_id}{attempt_seg}"
    status, sessions, detail = json_get(f"{app_base}/connect/sessions")
    if status != 200 or not isinstance(sessions, list) or not sessions:
        raise RuntimeError(f"{app_id} connect sessions: HTTP {status} {detail}")
    session = sessions[0]
    user_id = session["userId"]
    encoded_user = base64.urlsafe_b64encode(user_id.encode()).decode().rstrip("=")
    status, session_detail, detail = json_get(
        f"{app_base}/connect/sessions/{urllib.parse.quote(session['sessionId'])}?userId={encoded_user}"
    )
    if status != 200 or not isinstance(session_detail, dict):
        raise RuntimeError(f"{app_id} connect session detail: HTTP {status} {detail}")

    status, operations, detail = json_get(f"{app_base}/connect/operations")
    if status != 200 or not isinstance(operations, list) or not operations:
        raise RuntimeError(f"{app_id} connect operations: HTTP {status} {detail}")
    operation = operations[0]
    job_tag = urllib.parse.quote(operation["jobTag"], safe="")
    status, operation_detail, detail = json_get(
        f"{app_base}/connect/operations/detail?jobTag={job_tag}"
    )
    if status != 200 or not isinstance(operation_detail, dict):
        raise RuntimeError(f"{app_id} connect operation detail: HTTP {status} {detail}")
    if operation_detail.get("operationId") != operation.get("operationId"):
        raise RuntimeError(
            f"{app_id} connect operation detail returned a different operation"
        )
    return {
        "sessions": len(sessions),
        "operations": len(operations),
        "operationId": operation_detail.get("operationId"),
    }


def cases(version: str) -> list[dict]:
    common = [
        (
            "rdd-wordcount",
            "wordcount_rdd",
            [
                "--lines",
                "2000",
                "--vocab",
                "100",
                "--partitions",
                "3",
                "--iterations",
                "1",
            ],
            "SUCCEEDED",
        ),
        (
            "df-join-aqe",
            "df_join_aqe",
            ["--rows", "20000", "--customers", "100", "--sleep", "0"],
            "SUCCEEDED",
        ),
        (
            "window-sql",
            "window_sql",
            ["--rows", "10000", "--groups", "10"],
            "SUCCEEDED",
        ),
        ("sql-cache-union", "sql_cache_union", ["--rows", "10000"], "SUCCEEDED"),
        ("python-udf", "udf_python", ["--rows", "5000"], "SUCCEEDED"),
        (
            "broadcast-join",
            "broadcast_join",
            ["--rows", "20000", "--dim-rows", "100"],
            "SUCCEEDED",
        ),
        (
            "task-retries",
            "task_retries",
            ["--rows", "400", "--partitions", "4"],
            "SUCCEEDED",
        ),
        ("job-failed", "failing_job", ["--mode", "task", "--good-jobs", "1"], "FAILED"),
        (
            "stage-retry",
            "stage_retry_demo",
            [
                "--cluster-data-dir",
                str(ROOT / ".cluster" / "state" / "data"),
                "--user",
                "alice",
                "--timeout",
                "60",
            ],
            "SUCCEEDED",
        ),
        (
            "shared-stages-multijob",
            "shared_stages_multijob",
            ["--rows", "1000"],
            "SUCCEEDED",
        ),
        ("barrier-scopes", "barrier_scopes", [], "SUCCEEDED"),
        ("big-dag", "big_dag", [], "SUCCEEDED"),
        (
            "dstream",
            "dstream_queue",
            [
                "--duration",
                "20",
                "--batch-seconds",
                "2",
                "--batches",
                "10",
                "--items-per-batch",
                "20",
            ],
            "SUCCEEDED",
        ),
        (
            "structured-streaming",
            "structured_streaming_rate",
            ["--duration", "20", "--rows-per-second", "100", "--trigger-seconds", "2"],
            "SUCCEEDED",
        ),
        (
            "long-running",
            "long_running",
            ["--duration", "15", "--task-ms", "20", "--rows", "2000", "--tick", "0.1"],
            "SUCCEEDED",
        ),
    ]
    if version.startswith("4.3"):
        common.append(
            (
                "spark-connect",
                "connect_demo",
                ["--rows", "2000", "--sleep", "10"],
                "SUCCEEDED",
            )
        )
    return [
        {"name": name, "workload": workload, "args": args, "expected": expected}
        for name, workload, args, expected in common
    ]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--only", help="comma-separated case names")
    parser.add_argument("--timeout", type=int, default=600)
    args = parser.parse_args()

    cluster = load_cluster()
    endpoints = json.loads((ROOT / ".cluster" / "endpoints.json").read_text())
    version = endpoints["sparkVersion"]
    shs = endpoints["sparkHistory"]["webapp"]
    selected = set(args.only.split(",")) if args.only else None
    report = {
        "sparkVersion": version,
        "startedAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "cases": [],
    }

    for case in cases(version):
        if selected is not None and case["name"] not in selected:
            continue
        result = dict(case)
        print(f"[matrix] {case['name']} -> {case['workload']}", flush=True)
        submitted = cluster.submit_spark(
            case["workload"],
            name=f"burrow-matrix-{version.replace('.', '')}-{case['name']}",
            attempts=1,
            args=case["args"],
            wait=False,
            wait_timeout=args.timeout,
        )
        if case["name"] == "dstream":
            result["liveStreaming"] = check_live_streaming(
                endpoints["rm"]["webapp"], submitted["appId"]
            )
        final = cluster.wait_app(submitted["appId"], args.timeout)
        state = final["state"]
        final_status = final["finalStatus"]
        result.update(
            {"appId": submitted["appId"], "state": state, "finalStatus": final_status}
        )
        if state != "FINISHED" or final_status != case["expected"]:
            raise RuntimeError(
                f"{case['name']} ended {state}/{final_status}; expected FINISHED/{case['expected']}"
            )
        checks = check_common(shs, submitted["appId"])
        if case["name"] == "spark-connect":
            checks["connect"] = check_connect(shs, submitted["appId"])
        result["checks"] = checks
        report["cases"].append(result)
        print(
            f"[matrix] {case['name']}: {state}/{final_status}, jobs={checks.get('jobs')}, "
            f"stages={checks.get('stages')}, sql={checks.get('sql')}",
            flush=True,
        )

    report["finishedAt"] = time.strftime("%Y-%m-%dT%H:%M:%S%z")
    out = ROOT / ".cluster" / f"verification-matrix-{version}.json"
    out.write_text(json.dumps(report, indent=2) + "\n")
    print(f"[matrix] report: {out}")


if __name__ == "__main__":
    main()
