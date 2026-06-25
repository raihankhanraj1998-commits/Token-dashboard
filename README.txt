TOKEN DASHBOARD V6 BEST

Best improvements:
- Multiple PC uploader supported.
- Each uploaded token includes source_pc.
- Dashboard shows PC name in token card.
- Active duplicate tokens are skipped by uploader.
- 60 second countdown.
- Expired token auto delete.
- Tampermonkey claim helper uses ETag + If-Match.
- Same token will not go to multiple scripts if you use the helper.

Login:
ID: Raihan
Password: Raihan1995#

Website upload files:
- index.html
- app.js
- netlify.toml
- _redirects

Do NOT upload serviceAccountKey.json to website hosting.

Uploader:
1. Put serviceAccountKey.json next to main_pc_uploader_v6.py.
2. Run main_pc_uploader_v6.py or build EXE:
   BUILD_UPLOADER_EXE.bat
3. After build, copy serviceAccountKey.json into dist folder.
4. Run FirebaseTokenUploaderV6.exe on every PC where localhost token API works.

Optional PC name:
- Default source_pc = Windows computer hostname.
- You can set custom name:
  set SOURCE_PC=PC-1
  python main_pc_uploader_v6.py

Tampermonkey:
Use tampermonkey_claim_v6.js helper code.

Functions:
- await getSigninToken()
- await getSlotToken()
- await getSigninEncryptedToken()
- await getSlotEncryptedToken()

Firebase Rules:
{
  "rules": {
    "dashboard": { ".read": true, ".write": true },
    "token_pool": { ".read": true, ".write": true },
    "claimed_tokens": { ".read": true, ".write": true },
    "locks": { ".read": false, ".write": false },
    ".read": false,
    ".write": false
  }
}


Update: claimed_tokens/script get history auto deletes 5 seconds after claimed_at. Token TTL stays independent from this history TTL.
