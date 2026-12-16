#!/usr/bin/env python3
"""Check exactly what Git would include. Never print matching private content."""
import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
ALLOWED = set("""
.gitignore LICENSE README.md DEPLOY.md deploy package.json package-lock.json versions.json
analysis.mjs ccusage.mjs config.mjs history.mjs quota.mjs scan.mjs server.mjs store.mjs
web/app.js web/index.html web/style.css ops/patch-monitor.py ops/check-share.py
tests/core.test.mjs tests/smoke.test.mjs
""".split())
CHECKS = {
    '本机绝对路径': r'/(?:home|Users|data/projects|root)/[\w.-]+',
    '个人网络地址': r'(?:[\w.-]+\.ts\.net\b|\b(?:192\.168|10\.\d+|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.\d+\.\d+\b)',
    '凭据内容': r'-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:gh[pousr]_|github_pat_|sk-)[a-zA-Z0-9_-]{16,}|\bBearer\s+[\w.-]{18,}',
    '配置值': r'''(?i)["']?(?:api_key|access_token|refresh_token|client_secret|password)["']?\s*[:=]\s*["'][^"']{6,}''',
    '邮箱': r'[\w.+-]+@(?!example\.invalid\b)[\w-]+(?:\.[\w-]+)+',
    '会话文件名': r'rollout-\d{4}-\d\d-\d\dT[\d-]+[0-9a-f]{8}-[0-9a-f-]{27,}\.jsonl',
}


def git(*args):
    return subprocess.check_output(['git',*args],cwd=ROOT)


def main():
    problems=[]
    seen=set()
    for row in git('ls-files','--stage','-z').split(b'\0'):
        if not row:
            continue
        meta,name=row.decode().split('\t',1)
        mode,oid,stage=meta.split()
        if name not in ALLOWED:
            problems.append('存在清单外的文件，请在本机检查 Git 暂存区。')
            continue
        seen.add(name)
        if mode!=('100755' if name=='deploy' else '100644') or stage!='0':
            problems.append(f'{name} 文件类型、权限或合并状态异常')
            continue
        blob=git('cat-file','blob',oid)
        if b'\x00' in blob or len(blob)>256*1024:
            problems.append(f'{name} 存在二进制内容或文件过大')
            continue
        text=blob.decode('utf-8')
        for reason,pattern in CHECKS.items():
            match=re.search(pattern,text)
            if match:
                line=text.count('\n',0,match.start())+1
                problems.append(f'{name} 第 {line} 行疑似含有{reason}')
        if name=='package-lock.json':
            for key,pkg in json.loads(text)['packages'].items():
                if key and (not pkg.get('resolved','').startswith('https://registry.npmjs.org/')
                            or not pkg.get('integrity','').startswith('sha512-')):
                    problems.append('依赖锁文件中存在来源或完整性信息异常的条目')
    if seen!=ALLOWED:
        problems.append('缺少分享所需文件 '+', '.join(sorted(ALLOWED-seen)))
    if problems:
        print('\n'.join(problems),file=sys.stderr)
        return 1
    print(f'暂存区检查通过，共 {len(seen)} 个源码、测试与说明文件。请继续人工核对改动。')
    return 0


if __name__=='__main__':
    sys.exit(main())
