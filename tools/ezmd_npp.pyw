# -*- coding: utf-8 -*-
"""ezMD 읽기전용 확장의 [Notepad++ 로 열기] 단추가 부르는 도우미 (세과장 2026-12-03, 대표님 "진짜로 열기").
크롬이 ezmd-npp:<경로> 링크를 넘기면, 그 경로가 실제로 있는 .md 파일일 때만 Notepad++ 로 연다.
아무 웹페이지나 이 링크를 만들 수 있으므로: 명령 줄을 만들지 않고(셸 안 거침), md 파일이 아니면 아무것도 하지 않는다.
등록 · 해제: ezmd_npp_등록.py
"""
import os
import subprocess
import sys
import urllib.parse

SCHEME = 'ezmd-npp:'
OWN_EXT = ('.md', '.markdown')


def find_npp():
    for base in (os.environ.get('ProgramFiles'), os.environ.get('ProgramFiles(x86)'), os.environ.get('ProgramW6432')):
        if base:
            p = os.path.join(base, 'Notepad++', 'notepad++.exe')
            if os.path.isfile(p):
                return p
    return None


def main():
    if len(sys.argv) < 2 or not sys.argv[1].lower().startswith(SCHEME):
        return
    path = urllib.parse.unquote(sys.argv[1][len(SCHEME):]).strip().strip('"').lstrip('/')
    path = os.path.normpath(path)
    if not path.lower().endswith(OWN_EXT) or not os.path.isfile(path):
        return
    npp = find_npp()
    if npp:
        subprocess.Popen([npp, path], close_fds=True)


if __name__ == '__main__':
    main()
