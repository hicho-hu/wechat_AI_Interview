"""Build a reviewable patch without writing outside the current workspace."""
from pathlib import Path
import difflib

root = Path('/Users/huichao/PycharmProjects/AI_Interview')
changes = {}
path = 'app/infrastructure/storage/oss_storage.py'
old = (root / path).read_text()
changes[path] = old.replace('    def path(self, key):', '''    def direct_upload_url(self, asset):
        require(
            self.cloud_key(asset.object_key)
            and "/incoming/" in asset.object_key
            and asset.status == "PENDING_UPLOAD",
            "MEDIA_INVALID_STATE",
            "仅可签发待上传对象的直传地址",
            409,
        )
        return self._run(
            lambda: self.bucket().sign_url(
                "PUT",
                asset.object_key,
                self.settings.upload_url_seconds,
                headers={"Content-Type": asset.mime_type},
                slash_safe=True,
            )
        )

    def path(self, key):''')
path = 'app/modules/media/service.py'
old = (root / path).read_text()
changes[path] = old.replace('    def complete(self, asset_id, data):', '''    def direct_upload_ticket(self, asset_id):
        row = owned(self.db, MediaAsset, asset_id, self.uid)
        require(
            row.status == "PENDING_UPLOAD" and aware(row.expires_at) > utcnow(),
            "MEDIA_INVALID_STATE",
            "文件已完成上传或已过期",
            409,
        )
        identity = IdentityService(self.rt, self.db, self.uid)
        identity.require_consents("PRIVACY", "TERMS")
        if row.media_type in ("AUDIO", "VIDEO", "SESSION_AUDIO", "SESSION_VIDEO", "PRACTICE_AUDIO"):
            identity.require_consents(
                "MICROPHONE", *(["CAMERA"] if row.media_type in ("VIDEO", "SESSION_VIDEO") else [])
            )
        if row.media_type == "PRACTICE_AUDIO":
            identity.require_consents("AI_PROCESSING")
        signer = getattr(self.rt.storage, "direct_upload_url", None)
        return {
            "asset_id": row.id,
            "upload_url": signer(row) if signer else self.rt.storage.url(row, "upload"),
            "method": "PUT",
            "headers": {"Content-Type": row.mime_type},
            "expires_in": self.rt.settings.upload_url_seconds,
        }

    def complete(self, asset_id, data):''')
path = 'app/api/media.py'
old = (root / path).read_text().replace('from fastapi import APIRouter, Depends, Query, Request', 'from fastapi import APIRouter, Depends, Query, Request, Response')
changes[path] = old.replace('@router.post("/media/{asset_id}/complete", response_model=Envelope)', '''@router.post("/media/{asset_id}/direct-upload-url", response_model=Envelope)
def direct_upload_url(
    asset_id: str,
    request: Request,
    response: Response,
    db=Depends(db_session, scope="function"),
    user=Depends(current_user),
):
    response.headers["Cache-Control"] = "private, no-store"
    return ok(request, service(MediaService, request, db, user).direct_upload_ticket(asset_id))


@router.post("/media/{asset_id}/complete", response_model=Envelope)''')
changes['tests/test_miniprogram_upload.py'] = '''"""Mini program uploads use raw PUT without shipping an OSS SDK or credentials."""
from datetime import timedelta

from app.core.security import utcnow
from app.db.models import MediaAsset
from tests.conftest import data, login
from tests.test_oss_storage import IMAGE, enable_oss, ticket


def test_direct_upload_binds_owner_key_method_mime_and_preserves_finalization(client, monkeypatch):
    owner, _ = login(client)
    other, _ = login(client, "other-mini")
    _, _, objects, bucket = enable_oss(client, monkeypatch)
    upload = ticket(client, owner)
    path = f"/api/v1/media/{upload['asset_id']}/direct-upload-url"
    assert client.post(path).status_code == 401
    assert client.post(path, headers=other).status_code == 404
    calls = []

    def sign(method, key, seconds, **kwargs):
        calls.append((method, key, seconds, kwargs))
        return "https://test-bucket.oss-cn-hangzhou.aliyuncs.com/signed-object"

    monkeypatch.setattr(bucket, "sign_url", sign)
    response = client.post(path, headers=owner)
    result = data(response)
    assert "no-store" in response.headers["Cache-Control"]
    assert result["method"] == "PUT"
    assert result["headers"] == {"Content-Type": "image/png"}
    assert calls[0][0:2] == ("PUT", upload["object_key"])
    assert calls[0][3]["headers"] == result["headers"]
    assert "secret" not in response.text.lower()
    objects[upload["object_key"]] = (IMAGE, "image/png")
    data(client.post(f"/api/v1/media/{upload['asset_id']}/complete", headers=owner, json={}))
    assert client.post(path, headers=owner).status_code == 409


def test_direct_upload_rechecks_consent_and_expiry(client):
    owner, _ = login(client)
    upload = ticket(client, owner)
    path = f"/api/v1/media/{upload['asset_id']}/direct-upload-url"
    result = data(client.post(path, headers=owner))
    assert "purpose=upload" in result["upload_url"]
    data(client.delete("/api/v1/users/me/consents/PRIVACY", headers=owner))
    assert client.post(path, headers=owner).status_code == 403
    with client.app.state.runtime.db.session() as db:
        db.get(MediaAsset, upload["asset_id"]).expires_at = utcnow() - timedelta(seconds=1)
    assert client.post(path, headers=owner).status_code == 409
'''
diffs = []
for path, new in changes.items():
    original = (root / path).read_text() if (root / path).exists() else ''
    diffs.extend(difflib.unified_diff(original.splitlines(True), new.splitlines(True), fromfile='a/' + path if original else '/dev/null', tofile='b/' + path))
Path('backend/miniprogram-upload.patch').write_text(''.join(diffs))
print('Prepared backend/miniprogram-upload.patch')
