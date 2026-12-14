"""登录及账号头像接口。"""

import urllib.request

import accounts


class AccountAPI:
    def _handle_account_login(self, req_data):
        name = str(req_data.get("name") or "").strip()
        try:
            acct = accounts.get(name)
            created = False
            if acct is None:
                accounts.validate_name(name)
                if not req_data.get("create"):
                    self._send_json(404, {"ok": False, "notFound": True,
                                          "error": {"message": f"账号「{name}」还不存在。"}})
                    return
                acct = accounts.create(name)
                created = True
        except ValueError as exc:
            self._send_json(400, {"ok": False, "error": {"message": str(exc)}})
            return
        except OSError as exc:
            self._send_json(500, {"ok": False, "error": {"message": f"账号目录创建失败：{exc}"}})
            return
        accounts.touch_login(acct)
        print(f"[账号] {'新建并' if created else ''}登录：{acct.name}")
        self._send_json(200, {"ok": True, "created": created, "account": acct.public()})

    def _handle_account_avatar_get(self, parsed):
        qs = urllib.parse.parse_qs(parsed.query)
        name = (qs.get("name") or [""])[0].strip()
        acct = accounts.get(name) if name else None
        avatar_path, mime = acct.avatar_file() if acct else (None, None)
        if not avatar_path:
            self.send_error(404)
            return
        try:
            with open(avatar_path, "rb") as fh:
                data = fh.read()
        except OSError:
            self.send_error(404)
            return
        has_ver = bool((qs.get("v") or [""])[0].strip())
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "public, max-age=31536000" if has_ver else "no-cache")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def _handle_account_avatar_save(self, req_data):
        acct = accounts.current()
        try:
            updated = accounts.set_avatar(acct, req_data.get("avatar"))
        except ValueError as exc:
            self._send_json(400, {"ok": False, "error": {"message": str(exc)}})
            return
        except OSError as exc:
            self._send_json(500, {"ok": False, "error": {"message": f"头像保存失败：{exc}"}})
            return
        self._send_json(200, {"ok": True, "account": updated.public()})
