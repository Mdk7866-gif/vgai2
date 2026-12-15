# Quick deployment update — vgAI2

For authorized updates to an existing deployment. Read [the EC2 runbook](DOCKERHUB_DEPLOY.md) first. Never include the admin portal.

## 1. Check and commit the code in Ubuntu/WSL

```bash
cd ~/projects/other_websites/vgai2
git status
git add -p
git diff --cached --stat
git commit -m "Describe the change"
git push origin main
```

Do not add `.env`, `backend/.env`, or `frontendweb/.env.local`.

Stage any intended new files explicitly (`git add -p` skips untracked files) before committing.

## 2. Build and push Docker images from WSL

Use Bash with a working Docker daemon. Provide only production **public** values, never service-role keys or backend secrets.

```bash
(
set -eu
cd ~/projects/other_websites/vgai2
docker login --username mdk7866
read -rp 'NEXT_PUBLIC_SUPABASE_URL: ' vgaiPublicUrl
read -rp 'NEXT_PUBLIC_SUPABASE_ANON_KEY: ' vgaiPublicKey
docker build --platform linux/amd64 -t mdk7866/vgai2-backend:latest ./backend
docker build --platform linux/amd64 -t mdk7866/vgai2-frontend:latest \
  --build-arg "NEXT_PUBLIC_SUPABASE_URL=$vgaiPublicUrl" \
  --build-arg "NEXT_PUBLIC_SUPABASE_ANON_KEY=$vgaiPublicKey" \
  --build-arg "NEXT_PUBLIC_BACKEND_URL=/api" \
  ./frontendweb
docker push mdk7866/vgai2-backend:latest
docker push mdk7866/vgai2-frontend:latest
)
```

If you changed only backend files, build and push only `vgai2-backend`. If you changed only frontend files, build and push only `vgai2-frontend`. Changes to nginx, `compose.deploy.yaml`, or deployment documentation need `git pull` on EC2 but do not require an application image rebuild.

## 3. Pull and restart on EC2

SSH into EC2 and run:

```bash
cd /opt/vgai
git pull --ff-only
sudo docker compose -f compose.deploy.yaml pull
sudo docker compose -f compose.deploy.yaml up -d
sudo docker compose -f compose.deploy.yaml restart nginx
sudo docker compose -f compose.deploy.yaml ps
curl --fail --retry 12 --retry-connrefused --retry-delay 5 https://vgai2.com/api/health
```

Visit https://vgai2.com and test the changed feature.

## If a deployment fails

```bash
cd /opt/vgai
sudo docker compose -f compose.deploy.yaml logs --tail=100 backend frontend nginx
```

Do not run `docker compose down -v`: it is not needed for updates and can remove Docker-managed data. Keep `/opt/vgai/.env` and `/opt/vgai/certbot/`.
