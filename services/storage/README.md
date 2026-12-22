# SUMAF AI storage providers

## MEGA Cloud

The adapter wraps the official MEGAcmd scriptable client. It exposes only:
- account status (`mega-whoami`)
- listing (`mega-ls`)
- folder creation (`mega-mkdir`)
- upload (`mega-put`)
- download (`mega-get`)

No arbitrary shell command, delete, share, or credential entry is exposed. All remote paths are confined to `/SUMAF-AI`; all local paths are confined to the configured project workspace. Commands are passed as argument arrays with `shell:false`.

Authenticate out-of-band in MEGAcmd's own interactive login prompt. SUMAF AI must never receive or persist the MEGA account password, master key, or session token. The provider cannot report a connection as active until a trusted host with MEGAcmd is attached and `mega-whoami` succeeds.

Official command references: https://github.com/meganz/MEGAcmd and https://github.com/meganz/MEGAcmd/blob/master/UserGuide.md.
