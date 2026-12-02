#!/usr/bin/env bash
# Oracle Cloud Always Free ARM (Ubuntu 22.04 / aarch64) 初始化腳本
#
# 用途：在自建 VM 上安裝 Node.js LTS、pm2、cloudflared，clone 專案、
#       建置並以 pm2 常駐。冪等：重複執行不會炸（可安全重跑）。
#
# 執行前必須設定（缺一即報錯退出）：
#   export REPO_URL='https://github.com/<your-account>/<your-repo>.git'
#   sudo -E bash deploy/oracle/init.sh
#
# 【安全】JWT_SECRET 必須由使用者在部署後「手動」設定，絕對不得寫入本檔
#   或任何入庫檔案：
#     openssl rand -hex 32
#   然後寫入 /home/ubuntu/wolfgame/.env（該檔已在 .gitignore），
#   或以 pm2 環境變數 / systemd Environment 注入。
#   production 模式缺 JWT_SECRET 時伺服器會拒絕啟動（見 CONTRACT.md）。
#
# 【注意】本腳本只裝 cloudflared 執行檔，不自動建立 tunnel。
#   Dashboard token 遠端模式與 config.yml 本地模式二選一，請依 README 手動完成。
#
set -euo pipefail

APP_DIR="/home/ubuntu/wolfgame"
APP_USER="ubuntu"
NODE_SETUP_SCRIPT="setup_22.x"   # Node.js 22 → 目前 LTS（NodeSource 官方安裝腳本）
PM2_NAME="wolfgame"

echo "==> [1/8] 檢查必要環境變數"
: "${REPO_URL:?請先 export REPO_URL=<你的 Git 倉庫 URL>（本腳本不寫死任何網址）}"
echo "    REPO_URL=${REPO_URL}"

echo "==> [2/8] 以 root 權限檢查"
if [ "$(id -u)" -ne 0 ]; then
  echo "請用 sudo -E bash $0 執行（保留 REPO_URL 環境變數）" >&2
  exit 1
fi

echo "==> [3/8] 安裝系統套件（apt，冪等）"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y --no-install-recommends \
  curl ca-certificates git build-essential

echo "==> [4/8] 安裝 Node.js ${NODE_SETUP_SCRIPT}（目前 LTS）與 npm（冪等）"
# NodeSource setup_22.x 會自帶 Node.js 22 (LTS) + npm；重跑會覆蓋 sources list，不炸。
if ! command -v node >/dev/null 2>&1 || [ "$(node -p 'process.versions.node.split(".")[0]')" != "22" ]; then
  curl -fsSL "https://deb.nodesource.com/${NODE_SETUP_SCRIPT}" | bash -
  apt-get install -y nodejs
else
  echo "    Node.js $(node -v) 已安裝，略過"
fi
node -v
npm -v

echo "==> [5/8] 安裝 pm2（全域，冪等）"
if ! command -v pm2 >/dev/null 2>&1; then
  npm i -g pm2
else
  echo "    pm2 $(pm2 -v) 已安裝，略過"
fi

echo "==> [6/8] 安裝 cloudflared（下載官方 .deb，冪等）"
if ! command -v cloudflared >/dev/null 2>&1; then
  ARCH="$(dpkg --print-architecture)"   # aarch64 環境應為 arm64
  CF_DEB="/tmp/cloudflared-linux-${ARCH}.deb"
  curl -fsSL -o "${CF_DEB}" \
    "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${ARCH}.deb"
  apt-get install -y "${CF_DEB}"
  rm -f "${CF_DEB}"
else
  echo "    cloudflared $(cloudflared --version) 已安裝，略過"
fi

echo "==> [7/8] 取得原始碼並建置（冪等）"
if [ ! -d "${APP_DIR}/.git" ]; then
  # 目錄不存在 → clone；存在但不是 git repo → 報錯，不覆蓋使用者資料
  if [ -e "${APP_DIR}" ]; then
    echo "${APP_DIR} 已存在但不是 git 倉庫，請手動檢查後再跑" >&2
    exit 1
  fi
  sudo -u "${APP_USER}" git clone "${REPO_URL}" "${APP_DIR}"
else
  echo "    倉庫已存在，改為更新（git pull --ff-only）"
  sudo -u "${APP_USER}" git -C "${APP_DIR}" pull --ff-only || \
    echo "    警告：pull 失敗（離線或非 fast-forward），沿用現有檔案繼續"
fi
cd "${APP_DIR}"
sudo -u "${APP_USER}" npm ci
sudo -u "${APP_USER}" npm run build

echo "==> [8/8] 以 pm2 啟動並設定開機自啟（冪等）"
# 已存在則 restart，不存在則 start；兩者都不會因重跑而失敗。
# V4：Oracle 走 Cloudflare Tunnel，只信 Cloudflare 覆寫的 CF-Connecting-IP。
# NODE_ENV=production 會強制 JWT_SECRET、cookie Secure、關閉 dev-only 端點。
if sudo -u "${APP_USER}" pm2 describe "${PM2_NAME}" >/dev/null 2>&1; then
  sudo -u "${APP_USER}" env NODE_ENV=production TRUST_PROXY=cloudflare \
    pm2 restart "${PM2_NAME}" --update-env
else
  sudo -u "${APP_USER}" env NODE_ENV=production TRUST_PROXY=cloudflare \
    pm2 start dist/server/server/index.js --name "${PM2_NAME}"
fi
sudo -u "${APP_USER}" pm2 save

# 開機自啟：pm2 startup 會產生並登錄 systemd unit（冪等，重跑不炸）。
# 本腳本已以 root 執行，故可直接完成；重開機後 systemd 會還原 pm2 save 的行程。
sudo -u "${APP_USER}" pm2 startup systemd -u "${APP_USER}" --hp "/home/${APP_USER}" || \
  echo "    警告：pm2 startup 未成功，請依上方輸出手動執行該行 sudo 指令"
systemctl enable --now "pm2-${APP_USER}.service" 2>/dev/null || \
  echo "    警告：systemd unit 名稱可能不同，請用 systemctl list-units | grep pm2 確認"

echo
echo "================================================================"
echo " 初始化完成。"
echo
echo " 接下來請【手動】完成（不可自動化 / 不可入庫）："
echo "  1) 產生並設定 JWT_SECRET："
echo "       openssl rand -hex 32"
echo "     把結果（≥32 字元）寫入 ${APP_DIR}/.env 或注入 pm2/systemd 環境，"
echo "     然後 pm2 restart ${PM2_NAME} --update-env。切勿提交到 Git。"
echo "  2) 設定 Cloudflare Tunnel（二選一）："
echo "       (A) Dashboard token 遠端模式：cloudflared service install <TOKEN>"
echo "       (B) 本地管理模式：填好 deploy/cloudflared/config.yml 後"
echo "           cloudflared service install"
echo "  3) 開機自啟已由本腳本自動設定（pm2 startup systemd + systemctl enable）。"
echo "       可驗證：systemctl status pm2-${APP_USER}.service"
echo "       若上方出現警告，請依輸出手動執行該行 sudo 指令，再 pm2 save。"
echo "       （pm2 save 已執行，重開機後會還原 ${PM2_NAME}）"
echo "  4) 健康檢查：curl http://127.0.0.1:3000/api/health"
echo "================================================================"
