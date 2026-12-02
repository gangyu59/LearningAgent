"""设置页的「一键同步」：先推代码（deploy/deploy.sh），再双向合并学习数据（deploy/sync-data.sh）。

只有放了 deploy/deploy.conf 的电脑能发起；Mac mini 上没有这个文件，接口只会回答“不可用”。"""
import asyncio
import os
import time
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

router = APIRouter(prefix="/api/sync")
ROOT = Path(__file__).resolve().parent.parent
CONF = ROOT / "deploy" / "deploy.conf"
LAST = ROOT / "data" / "last_sync.txt"
STEPS = (("推送代码", "deploy/deploy.sh"), ("同步学习数据", "deploy/sync-data.sh"))
TIMEOUT = 420
_lock = asyncio.Lock()


@router.get("/status")
def status():
    return {"available": CONF.is_file(), "running": _lock.locked(),
            "last": int(LAST.read_text()) if LAST.is_file() else None}


async def _run(script: str):
    env = {k: v for k, v in os.environ.items() if k not in ("JC_DB", "DEPLOY_CONF")}
    p = await asyncio.create_subprocess_exec("bash", str(ROOT / script), cwd=str(ROOT), env=env, stdin=asyncio.subprocess.DEVNULL,
                                             stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT, start_new_session=True)
    try:
        out, _ = await asyncio.wait_for(p.communicate(), TIMEOUT)
    except asyncio.TimeoutError:
        os.killpg(p.pid, 9)
        await p.wait()
        return False, "超过 %d 秒没有完成，已中止" % TIMEOUT
    return p.returncode == 0, out.decode("utf-8", "replace").strip()


class SyncIn(BaseModel):
    confirm: bool


@router.post("")
async def sync_now(body: SyncIn, request: Request):
    # 要求 JSON 请求：别的网站无法在不经预检的情况下让浏览器替它触发同步
    if not request.headers.get("content-type", "").startswith("application/json") or not body.confirm:
        raise HTTPException(400, "请求格式不对")
    if not CONF.is_file():
        raise HTTPException(409, "这台机器不能发起同步，请在电脑上点同步")
    if _lock.locked():
        raise HTTPException(409, "正在同步中，请稍候")
    async with _lock:
        log = []
        for name, script in STEPS:
            ok, out = await _run(script)
            log.append("【%s】\n%s" % (name, out))
            if not ok:
                return {"ok": False, "failed": name, "log": "\n\n".join(log)}
        LAST.parent.mkdir(parents=True, exist_ok=True)
        LAST.write_text(str(int(time.time())))
        return {"ok": True, "log": "\n\n".join(log)}
