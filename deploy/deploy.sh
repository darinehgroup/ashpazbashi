#!/usr/bin/env bash
# نصب روی سرور دارینه: https://ashpazbashi.darineh.com
#
#   deploy/deploy.sh                    همین کد (حتی commit‌نشده) را می‌فرستد، روی سرور می‌سازد و اجرا می‌کند
#   deploy/deploy.sh status             وضعیت، و نسخه‌هایی که می‌شود به آن‌ها برگشت
#   deploy/deploy.sh rollback <نسخه>    برگشت به یک نسخه‌ی قبلی؛ پایگاه داده برنمی‌گردد
#   deploy/deploy.sh logs               لاگ برنامه
#   deploy/deploy.sh setup-link         پیوند ساختن خانه، تا وقتی خانه ساخته نشده است
#
# کلیدها در ‎.env همان پوشه‌ی سرور هستند، نه اینجا. بلوک Caddy در deploy/ashpazbashi/Caddyfile است.
set -euo pipefail

target=${DEPLOY_SSH_TARGET:-ubuntu@94.183.176.193}
dir=/opt/darineh/ashpazbashi
url=https://ashpazbashi.darineh.com
keep=5
service=ashpazbashi
ssh_cmd="ssh -o BatchMode=yes -o ConnectTimeout=30 -o ServerAliveInterval=60"
cd "$(dirname "$0")/.."

say() { printf '\033[1m==> %s\033[0m\n' "$*"; }
die() { printf 'deploy: %s\n' "$*" >&2; exit 1; }
remote() { $ssh_cmd "$target" "set -euo pipefail; cd '$dir'; $*"; }

# Until the health check of the image is content.
# shellcheck disable=SC2016
wait_healthy='for i in $(seq 1 30); do
  state=$(docker inspect -f "{{.State.Health.Status}}" darineh-ashpazbashi 2>/dev/null || echo none)
  [ "$state" = healthy ] && { echo "سالم است"; exit 0; }
  sleep 2
done
docker compose logs --tail 40; echo "سرویس سالم نشد" >&2; exit 1'

# From the server, through Caddy and the certificate: this computer may still remember an old DNS answer.
check_url() {
  remote "curl -fsS -o /dev/null --retry 3 --retry-all-errors --max-time 20 '$url/api/health'" || die "$url/api/health جواب نداد"
  say "$url بالاست"
}

case ${1:-deploy} in
  status)
    remote "docker compose ps --format 'table {{.Service}}\t{{.Status}}'; echo; docker images $service --format '{{.Tag}}  {{.CreatedSince}}' | grep -v latest"
    ;;
  logs) remote "docker compose logs --tail 200 --no-log-prefix" ;;
  setup-link) remote "docker compose logs --no-log-prefix" | grep -o "$url/#/setup/.*" | tail -n 1 ;;
  rollback)
    [[ ${2:-} =~ ^[0-9]{8}-[0-9]{6}$ ]] || die 'نسخه لازم است: deploy/deploy.sh rollback <نسخه>  (فهرست: status)'
    remote "docker tag $service:$2 $service:latest; docker compose up -d --no-build; $wait_healthy"
    check_url
    ;;
  deploy)
    version=$(date +%Y%m%d-%H%M%S)
    remote "test -f .env" || die "روی سرور $dir/.env نیست؛ نمونه: .env.example"
    say "فرستادن کد"
    # What Git knows or would know; so nothing private and no node_modules.
    git ls-files -z --cached --others --exclude-standard | while IFS= read -r -d '' file; do
      if [ -e "$file" ]; then printf '%s\0' "$file"; fi
    done | rsync -az --from0 --files-from=- -e "$ssh_cmd" ./ "$target:$dir/src-$version/"
    rsync -az -e "$ssh_cmd" deploy/ashpazbashi/docker-compose.yml "$target:$dir/docker-compose.yml"
    say "ساختن و اجرا ($version)"
    remote "rm -rf src; mv src-$version src
      if [ -n \"\$(docker compose ps -q)\" ]; then docker compose exec -T $service npm run --silent backup || echo 'هنوز چیزی برای پشتیبان نیست'; fi
      docker compose build -q; docker tag $service:latest $service:$version
      docker compose up -d --no-build
      docker images $service --format '{{.Tag}}' | grep -v latest | sort -r | tail -n +$((keep + 1)) | sed 's/^/$service:/' | xargs -r docker rmi
      $wait_healthy"
    check_url
    ;;
  *) sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
