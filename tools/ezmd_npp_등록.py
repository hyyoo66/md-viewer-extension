# -*- coding: utf-8 -*-
"""ezmd-npp: 링크를 이 PC 에 등록 · 해제한다 (현재 사용자만, HKCU. 관리자 권한 필요 없음). 세과장 2026-12-03.
  py ezmd_npp_등록.py          등록
  py ezmd_npp_등록.py 해제      해제
"""
import os
import sys
import winreg

KEY = r'Software\Classes\ezmd-npp'
HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, 'ezmd_npp.pyw')


def pythonw():
    p = os.path.join(os.path.dirname(sys.executable), 'pythonw.exe')
    return p if os.path.isfile(p) else sys.executable


def register():
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, KEY) as k:
        winreg.SetValueEx(k, '', 0, winreg.REG_SZ, 'URL:ezMD Notepad++ 로 열기')
        winreg.SetValueEx(k, 'URL Protocol', 0, winreg.REG_SZ, '')
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, KEY + r'\shell\open\command') as k:
        winreg.SetValueEx(k, '', 0, winreg.REG_SZ, '"%s" "%s" "%%1"' % (pythonw(), SCRIPT))
    print('등록함:', KEY, '->', SCRIPT)


def unregister():
    for sub in (r'\shell\open\command', r'\shell\open', r'\shell', ''):
        try:
            winreg.DeleteKey(winreg.HKEY_CURRENT_USER, KEY + sub)
        except OSError:
            pass
    print('해제함:', KEY)


if __name__ == '__main__':
    unregister() if sys.argv[1:2] == ['해제'] else register()
