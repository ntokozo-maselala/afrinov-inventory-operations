<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-12-004</b></td>
<td align="center"><b><i>Deployment</i></b><br><i>Operations</i></td>
<td align="center"><sub>Last updated</sub><br><b>21/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-12-004 updated=2026-12-21 by="Ntokozo Maselala" body=5dc46df97158 -->

# Deployment

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** feature/audit-p1-go-live-safety (ADR-036, ADR-037), 2026-11-12; accounts (7.3), the import's kept data and Data to check (10.5) and upkeep against 6bcf296, 2026-12-02; the job cards steps of 7.5 against PR #239, 2026-12-08; the job cards settings, accounts and checklist of Part 7 against 03c6d0a, 2026-12-11; the performance check of Part 9 (QA-08) against `scripts/check-performance.ts` on PR #253, 2026-12-19

This is the step-by-step guide for putting Afrinov Inventory into production,
from an empty server to the day the workbook is retired, and for looking after
it afterwards. Follow the parts in order and tick each step. Commands are for
the server's terminal unless a step says otherwise. Where a value is yours to
choose, it is shown in angle brackets, like `<stock.afrinov.co.za>`.

**Who does it:** an Admin comfortable with a Linux terminal, or the business's
IT provider, with the business owner for the decisions in Part 0. Allow one
day for Parts 1 to 8, and the go-live weekend for Part 10.

## How it fits together

```
 Browser at the store ── HTTPS ──▶ nginx on the server (screens + /api/v1)
                                        │ 127.0.0.1:4000
                                        ▼
                                  backend container ── 127.0.0.1:5432 ──▶ db container (PostgreSQL 16)
                                                                               ▲
                                  backup container ── every evening ───────────┘
                                        │ encrypted copies
                                        ├──▶ backup disk on the server (7 days)
                                        └──▶ Azure Blob Storage, Johannesburg (30 days daily, 12 months monthly)
```

Everything except nginx runs in Docker, from `apps/backend/docker-compose.yml`
with the production overrides in `apps/backend/docker-compose.prod.yml`. The
database and the API answer only on the server itself; only nginx (ports 80
and 443) faces the network. Both files bind them to `127.0.0.1`, so a
`docker compose` run that missed the overlay is still closed to the network;
the overlay adds the restart policy.

---

## Part 0 — Decide and gather before you start

| # | What | Recommended | Why |
|---|---|---|---|
| 0.1 | **The server** | A small Ubuntu 24.04 LTS virtual machine in Azure *South Africa North* (2 vCPU, 4 GB RAM, for example size B2s), with a second 32 GB data disk for backups | The business already uses Microsoft 365 and the backups go to Azure in Johannesburg; a cloud server keeps running through load-shedding at the store. Any Ubuntu 24.04 server with these resources works, including one in the office on a UPS. RECOMMENDED |
| 0.2 | **The web address** | `stock.afrinov.co.za` | Whoever manages the `afrinov.co.za` DNS adds an A record pointing it at the server's public IP address. |
| 0.3 | **Two Admins** | Two named people | One resets the other's forgotten password; once two exist, the system keeps two (ADR-036). |
| 0.4 | **Who holds the backup key** | Both Admins in a password manager; the business owner a sealed paper copy | Lose every copy of the key and every backup is lost with it. |
| 0.5 | **Azure subscription** | Pay-as-you-go, under Afrinov's Microsoft account | Microsoft 365 doesn't include Azure. Needed for the server (if 0.1 is followed) and for backups. |
| 0.6 | **The workbook and the count date** | The current stock workbook, and the date of the go-live stock count | The import loads the counted balances once, dated the count day (Part 10). |
| 0.7 | **The store's people** | Names and roles for every account, and each worker's counter PIN | Accounts are created in Part 7; PINs let people confirm what they collect (ADR-034). |

Also have ready: SSH access to the server, an account that can use `sudo`,
and the Git URL of this repository.

---

## Part 1 — Prepare the server

**1.1 Update it and set the time zone** (backups and reports follow it):

```sh
sudo apt update && sudo apt -y upgrade
sudo timedatectl set-timezone Africa/Johannesburg
```

**1.2 Install Docker Engine and the Compose plugin** (Compose 2.24 or later is
needed for the production overrides). Follow Docker's guide for Ubuntu
(docs.docker.com → Install Docker Engine on Ubuntu, "Install using the apt
repository"), then:

```sh
sudo usermod -aG docker "$USER"     # sign out and back in afterwards
docker compose version              # must show v2.24 or later
```

**1.3 Install Node 24** (to build the screens and run the import and check
scripts), Git, nginx and Certbot:

```sh
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs git nginx certbot python3-certbot-nginx
node --version                      # v24.x
```

**1.4 Mount the backup disk** at `/mnt/backup` (Azure: attach the data disk
from 0.1 first). Find it with `lsblk`; it is the empty disk of the size you
chose, for example `/dev/sdc`. Only for a new, empty disk:

```sh
sudo mkfs.ext4 /dev/<sdc>
sudo mkdir -p /mnt/backup
echo "UUID=$(sudo blkid -s UUID -o value /dev/<sdc>) /mnt/backup ext4 defaults,nofail 0 2" | sudo tee -a /etc/fstab
sudo mount -a && df -h /mnt/backup
sudo mkdir -p /mnt/backup/afrinov && sudo chown 70 /mnt/backup/afrinov   # uid 70 is the backup service
```

**1.5 Open only what is needed.** On Azure, the network security group allows
22 (from the office's address only), 80 and 443. On the server:

```sh
sudo ufw allow OpenSSH
sudo ufw allow 'Nginx Full'
sudo ufw enable
```

- [ ] Server updated, time zone Africa/Johannesburg
- [ ] Docker and Compose 2.24+, Node 24, nginx, Certbot installed
- [ ] Backup disk mounted at `/mnt/backup`, `/mnt/backup/afrinov` owned by uid 70
- [ ] Firewall: only SSH, 80 and 443

---

## Part 2 — Get the code

```sh
sudo mkdir -p /opt/afrinov && sudo chown "$USER" /opt/afrinov
git clone <repository URL> /opt/afrinov
cd /opt/afrinov
git checkout main
git log --oneline -1                # note the commit: it is the version going live
cd afrinov-platform && npm ci
```

- [ ] Code at `/opt/afrinov`, commit noted
- [ ] `npm ci` finished without errors

---

## Part 3 — Configure

All production settings live in one file, `apps/backend/.env`, which Git
ignores. Make the secrets first, each on its own (hex keeps them safe inside
the database address):

```sh
cd /opt/afrinov/afrinov-platform/apps/backend
openssl rand -hex 24   # POSTGRES_PASSWORD
openssl rand -hex 48   # JWT_SECRET
openssl rand -hex 12   # SEED_ADMIN_PASSWORD (the first admin password; changed at first sign-in)
```

Use these new values, never one found in the repository or its history: an
old development admin password is readable there (SEC-07, `EXCEPTIONS.md`).

Create the file with `nano .env` (put each value straight in; never paste them
into email or chat):

```sh
# Use both Compose files, so plain `docker compose ...` is the production stack.
COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml

NODE_ENV=production
POSTGRES_PASSWORD=<the first value>
JWT_SECRET=<the second value>
SEED_ADMIN_PASSWORD=<the third value>

# nginx on this machine is the reverse proxy (reverse-proxy.md).
TRUST_PROXY=127.0.0.1

# Backups (Part 8). BACKUP_REMOTE stays empty until the Azure step is done.
BACKUP_DISK=/mnt/backup/afrinov
BACKUP_REMOTE=
BACKUP_AT=18:30

# For the import and check scripts run on this server (not used by the containers).
DATABASE_URL=postgresql://afrinov:<the first value>@127.0.0.1:5432/afrinov?schema=public
```

```sh
chmod 600 .env
```

| Setting | What it does |
|---|---|
| `COMPOSE_FILE` | Makes every `docker compose` command include the production overrides |
| `NODE_ENV` | `production`: refuses weak secrets and demo data |
| `POSTGRES_PASSWORD` | The database password; the backend's address is built from it |
| `JWT_SECRET` | Signs sign-ins; at least 32 bytes; changing it signs everyone out |
| `SEED_ADMIN_PASSWORD` | Creates `admin@afrinov.local` on the first start; required on every start, and never changes an existing password |
| `TRUST_PROXY` | The proxy's address, so sign-in limits count each person, not the proxy (ADR-036) |
| `BACKUP_DISK`, `BACKUP_REMOTE`, `BACKUP_AT` | Where and when backups go (ADR-037) |
| `DATABASE_URL` | Lets the scripts in Parts 10 and 11 reach the database from this server |

Optional, with their defaults: `PROCUREMENT_ENABLED=true`,
`API_DOCS_ENABLED` (off in production), `BACKUP_KEEP_DAYS=7`,
`RATE_LIMIT_AUTH=5`, `RATE_LIMIT_GLOBAL=1000`. Leave `CORS_ORIGIN` unset: the
screens and the API share one address.

Write the three secrets into the password manager now.

- [ ] `apps/backend/.env` written, `chmod 600`
- [ ] Secrets stored in the password manager

---

## Part 4 — Start the database and the API

```sh
cd /opt/afrinov/afrinov-platform/apps/backend
docker compose up -d --build db backend
docker compose logs backend | tail -30
```

The log should show the migrations applied, then **"Seed complete: roles,
permissions, settings and the admin account. No demo data"**, then the server
listening. Check it from the server:

```sh
curl -s http://127.0.0.1:4000/health/ready     # {"status":"ready","database":"connected",...}
docker compose ps                               # db and backend "running"; db port 127.0.0.1:5432 only
```

If the backend stops at once, read `docker compose logs backend`: a missing
`SEED_ADMIN_PASSWORD`, a short `JWT_SECRET` or `TRUST_PROXY=true` each stop it
with a message saying so.

Then check the stock floor is in place (ADR-047): the database itself refuses
any balance below zero, so it is there before any stock is loaded. From
`/opt/afrinov/afrinov-platform/apps/backend`:

```sh
npm run check:issued-stock      # "Checked 0 stock balances and 0 issues. Everything adds up."
```

If it says the stock floor constraint is missing, run the command it prints
before going on.

- [ ] Backend healthy, no demo data
- [ ] Ports show `127.0.0.1` only
- [ ] `check:issued-stock` says everything adds up (stock floor in place)

---

## Part 5 — Build the screens

```sh
cd /opt/afrinov/afrinov-platform
npm run build --workspace=@afrinov/frontend
sudo mkdir -p /srv/afrinov/frontend
sudo rsync -a --delete apps/frontend/dist/ /srv/afrinov/frontend/
```

The build refuses to run if demo mode is switched on
(`VITE_FRONTEND_ONLY` or `VITE_DEMO_AUTH_ENABLED`), so a production bundle
always talks to the real API.

- [ ] Screens built and copied to `/srv/afrinov/frontend`

---

## Part 6 — The web address and HTTPS

**6.1** Check the DNS record from 0.2 has reached the server:
`dig +short <stock.afrinov.co.za>` shows its public IP.

**6.2** Create `/etc/nginx/sites-available/afrinov` (`sudo nano ...`) with
plain HTTP first; Certbot turns it into HTTPS in the next step:

```nginx
server {
    listen 80;
    server_name <stock.afrinov.co.za>;

    root /srv/afrinov/frontend;
    location / {
        try_files $uri /index.html;              # the screens are one page
    }

    location /api/v1/ {
        proxy_pass http://127.0.0.1:4000;
        proxy_set_header Host $host;
        # Replaces whatever the browser sent, so the address can't be faked.
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        client_max_body_size 12m;                # quotation PDFs go up to 10 MB
    }
}
```

```sh
sudo ln -s /etc/nginx/sites-available/afrinov /etc/nginx/sites-enabled/afrinov
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx --redirect -d <stock.afrinov.co.za>   # a free certificate, renewed automatically
sudo certbot renew --dry-run                                # proves renewal will work
```

Certbot adds the HTTPS server and sends plain HTTP to it. Why each line is
there: `reverse-proxy.md`.

**6.3** From a computer at the store, open `https://<stock.afrinov.co.za>`:
the sign-in page appears with a padlock. Check the API through the proxy:
`https://<stock.afrinov.co.za>/api/v1/health/ready`.

**6.4** Sign in once (Part 7), then on the server run
`docker compose logs backend | grep "incoming request" | tail -3`: the
addresses shown should be the store's, not `127.0.0.1`. If they are
`127.0.0.1`, `TRUST_PROXY` or the nginx `X-Forwarded-For` line is wrong.

- [ ] HTTPS works at the web address, certificate from Certbot
- [ ] Logs show the store's address

---

## Part 7 — First sign-in and setup in the app

**7.1** Sign in as `admin@afrinov.local` with `SEED_ADMIN_PASSWORD`. At once
choose **Change password** in the header and set a strong one. Every other
sign-in of the account ends.

**7.2 Settings**, as Admin, in this order:

| Section | Set |
|---|---|
| General | Company name; where people start |
| Purchase orders | Afrinov's VAT number, delivery address and contact, invoice and RFQ email addresses, the order small print; **first order number** set past the last number used in the workbook; who signs from what amount; exchange rates for USD, EUR and GBP |
| Inventory | Write-off approval limit; tool loan periods; receipt confirmation on **Ask** for now; how long slip photos are kept |
| Projects | Days the business is closed. The year's public holidays, listed twice: in **Public holidays**, so time worked on them is paid at the holiday rate, and in **Closed days**, so they don't count as working days. The working day and overtime rules, whose defaults are the owner's of 2 Dec 2026 (ADR-060), and lunch (12:00 for an hour unless changed, ADR-073). The day job cards start stays blank until Recipients and accounts are ready |
| Security | Minutes without activity before sign-out (60 unless the business says otherwise) |

**7.3 Accounts** (Settings → Users): one per person, with their real email and
the roles their job needs (the store controller, Procurement, the signers,
technicians, Sales, the **Workshop Manager**, who approves project issues,
quality plans and working days, the **Quality Engineers**, who keep each
project's quality file (`04-processes/quality-control.md`), the
**Timekeeper**, who records each worker's day until job cards start
(`04-processes/project-control.md`), **HR**, who loads the clock times, and each **Supervisor**, who sees job cards,
timesheets and who is busy without changing any). Each
worker or contractor who will send their own job card also needs a sign-in,
linked to their name on Recipients. Give the **second Admin** the Admin role now; until then
Settings → Users and the Dashboard warn. The password you type for each new
account is a starting one: the person signs in with it once and must choose
their own, so nobody else knows it. Tell them the starting password in
person.

Give the **store controller role to a second person** too, whoever covers the
store (ADR-042). A write-off over the limit needs someone other than the
person who asked; with one store controller that is always Admin, who would
then also be the store's only cover. The second person approves the store
controller's write-offs and runs the store when they are away.

**7.4 Recipients and PINs** (Recipients): the workers, contractors, machines
and sites stock is issued to; set each worker's and contractor's counter PIN.
Once every PIN is set and the counter is ready, change receipt confirmation
from **Ask** to **Required** (Inventory settings).

A slip moves the stock the moment it is posted, whether or not anyone
confirms it: the goods have left the shelf, so the stock figures say so. The
confirmation records who took them (ADR-034, kept on 25 Nov 2026). On
**Required** the hand-over step can't be skipped without a reason, and the
Dashboard shows **Slips not confirmed**; on **Ask** it doesn't.

Recipients, suppliers and projects in the workbook are also created by the
import in Part 10; anything created here first is kept, not duplicated.

**7.5 Project Control** (ADR-060, `04-processes/project-control.md`, "Before
the first day is recorded"), once the recipients are in:

1. Give each worker and contractor their **trade** on Recipients (the store
   controller or the Workshop Manager). It prices their hours; without it
   they can't be put on a crew or have a day recorded.
2. Check the **workshop activities** on Job cards → Days without a card
   (maintenance, cleaning, training and so on), and add any the workshop uses.
3. For each **running job**, Sales accepts the quotation the client ordered
   as its budget (Sales RFQ → Client ordered: accept as budget), and the
   project's manager plans each step's crew.

- [ ] Admin password changed
- [ ] Settings filled in, first order number past the workbook's
- [ ] Accounts created, second Admin given the role
- [ ] A second person given the store controller role
- [ ] Recipients and PINs (or noted for Part 10)
- [ ] Timekeeper account created
- [ ] For job cards: HR account created, the account of each worker and contractor with a trade linked to their name on Recipients, lunch and overtime times confirmed, then the start day set in Settings → Projects (or noted for after Part 10)
- [ ] Public holidays in both Public holidays and Closed days
- [ ] Trades on Recipients, workshop activities checked, running jobs' budgets accepted (or noted for after Part 10)

---

## Part 8 — Backups

Full detail: `backup-and-recovery.md`. In short, from
`/opt/afrinov/afrinov-platform/apps/backend`:

**8.1 The key:**

```sh
mkdir -p secrets
openssl rand -base64 32 | tr -d '\n' > secrets/backup_key
sudo chown 70 secrets/backup_key && sudo chmod 400 secrets/backup_key
```

Copy the key into both Admins' password managers and onto the owner's sealed
paper copy (0.4) now.

**8.2 The off-site store in Azure.** Install the Azure CLI
(learn.microsoft.com → "Install the Azure CLI on Linux"), sign in to
Afrinov's Microsoft account, and run the setup:

```sh
az login                              # opens a sign-in page; use a browser on any device
bash backup/azure-setup.sh            # prints the storage account name: store it with the key
sudo chown 70 secrets/rclone.conf && sudo chmod 400 secrets/rclone.conf
```

Set `BACKUP_REMOTE=offsite:afrinov-backups` in `.env`.

**8.3 Start it and test it:**

```sh
docker compose up -d backup
docker compose run --rm backup now
docker compose run --rm --entrypoint /opt/afrinov-backup/restore.sh backup latest --drill
```

The first prints "copied off site", the second "restore test passed". In the
app, Settings → Data & backup shows both as green. Record the date, the file
and who did it in `docs/engineering/VERIFICATION_EVIDENCE.md`.

**8.4 A week later**, after seven good backups, lock the 30-day rule with the
command `azure-setup.sh` printed. It can't be undone.

- [ ] Key made and stored in three places
- [ ] Azure set up, `BACKUP_REMOTE` set
- [ ] First backup off site, restore test passed, evidence recorded
- [ ] Reminder set to lock the rule after a week

---

## Part 9 — Rehearse before go-live

The import runs **once** per database (`opening-balance.service.ts`). The
pilot import and the two-week parallel run therefore happen on a separate
rehearsal copy, never on production (`workbook-replacement-roadmap.md`,
Cutover and go-live):

1. On another machine (or the same server, as a second stack in another
   folder with its own `.env`), follow Parts 2 to 5 with `SEED_DEMO_DATA`
   unset. **On the same server**, before the rehearsal's first `up`, set in
   its `apps/backend/.env`:

   ```sh
   COMPOSE_PROJECT_NAME=afrinov-rehearsal
   COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml:docker-compose.rehearsal.yml
   DATABASE_URL=postgresql://afrinov:<its password>@127.0.0.1:5442/afrinov?schema=public
   ```

   The Compose files name no project, so without the first line a stack in
   any `apps/backend` folder is the project `backend`, production's name,
   and would take over production's containers and database volume. The
   override (`docker-compose.rehearsal.yml`) gives the rehearsal ports
   production doesn't use, its database on `127.0.0.1:5442` and its API on
   `127.0.0.1:4100`. Its `DATABASE_URL` must name port 5442: the import and
   check scripts of Part 10 connect through it, and Part 3's, on 5432, is
   production's, so the rehearsal's data would go into production. Wherever
   Parts 4 to 10 name `127.0.0.1:5432` or `127.0.0.1:4000`, the rehearsal
   uses these. Its backup service doesn't start, and if run it writes only to
   the rehearsal's own volume and copies nothing off site; leave Part 8 out,
   and skip the backups of Part 10 (10.4, 10.9) on the rehearsal.
2. Run the import into it (Part 10, steps 10.2 to 10.5) and work in it beside
   the workbook for two weeks.
3. At the end of the parallel run, before the go/no-go meeting, run the
   performance check. The targets are in `docs/engineering/QUALITY_GATES.md`,
   "Performance targets". **Never run `--writes` where it could reach
   production:** the Compose files map every stack's API to `127.0.0.1:4000`,
   so on the production server that address may be production's.

   - **The rehearsal on a machine of its own**, the size of the production
     server: run the full check there, writes included (they add a test item
     and its adjustments, which stay in its database volume; `docker compose
     down` keeps it, so delete the rehearsal afterwards with `docker compose -p
     afrinov-rehearsal down -v`, run in the rehearsal's own
     `afrinov-platform/apps/backend`, never on a server running production's
     stack), against its
     API on that machine (plain HTTP on 127.0.0.1, as Part 4 checks the API):

     ```sh
     cd <the rehearsal's folder>/afrinov-platform
     PERF_API_URL=http://127.0.0.1:4000/api/v1 PERF_EMAIL=<admin> \
       PERF_PASSWORD=<password> PERF_THROWAWAY_DATABASE=yes \
       npm run check:performance --workspace=@afrinov/backend -- --writes
     ```

     It ends with "Every performance target is met." (exit 0); a line marked
     MISS names what was slow or failed.
   - **The rehearsal on the production server:** don't run the check against
     it. The stock writes then can't be measured before go-live, which the
     performance gate requires, so going live needs an exception recorded in
     `docs/engineering/EXCEPTIONS.md` with every field `QUALITY_GATES.md`
     asks of one: the gate (Performance); the reason (the rehearsal shares
     the production server, so writes can't be measured safely); the
     mitigating control (the read-only run below, and someone watching the
     API log for refused stock writes, `Unhandled error` with an expired
     transaction, in the first weeks); the accountable owner; and a review
     date. After go-live (Part
     10), run the check read-only against production, before people start
     work, without `--writes` and without `PERF_THROWAWAY_DATABASE`. Exit 3,
     "Incomplete", means every page and export measured on the production host
     met its target and the writes weren't measured: record it with the
     exception. Exit 1, with lines marked MISS, means a page or export missed
     its target: treat it as a failed check.
4. At the go/no-go meeting, check the go-live gate in the roadmap. Then
   delete the rehearsal stack, its database included.

- [ ] Rehearsal done, go-live gate passed, rehearsal deleted
- [ ] Performance check: exit 0 on the rehearsal's own machine, or, with the
      rehearsal on the production server, an exception in `EXCEPTIONS.md`
      before go-live and exit 3 read-only on production after it

---

## Part 10 — Go-live day

**10.1** Close the store for the count and count every location onto the
workbook's count sheets. Production holds no stock yet, so the count screen
isn't used for this.

**10.2** Update the workbook with the counts. Put it on the server, for
example in `/opt/afrinov/import/`, then run the dry run until it reports no
blocking problems. From `/opt/afrinov/afrinov-platform/apps/backend`:

```sh
npm run import:workbook -- --file /opt/afrinov/import/<workbook.xlsm>
```

The first run writes `import-reports/mapping.xlsx` and
`import-reports/master-data.xlsx`; the store controller and the buyer review
and correct them, then run it again.

**10.3** Optionally load the supplier list from the order template the same
way: `npm run import:suppliers -- --file <file>`, then with
`--apply --database afrinov --actor <your email>`.

**10.4 Take a backup first:** `docker compose run --rm backup now`.

**10.5 The one production import**, dated the count day, as your own account:

```sh
npm run import:workbook -- --file /opt/afrinov/import/<workbook.xlsm> \
  --apply --database afrinov --date <YYYY-MM-DD> --actor <your email>
npm run import:workbook -- --file /opt/afrinov/import/<workbook.xlsm> --reconcile
npm run check:issued-stock && npm run check:catalogue && npm run check:units
```

`check:issued-stock` must say "Everything adds up": every balance equals its
ledger, none is below zero, and the stock floor constraint is in place
(ADR-047). Keep its output with the go-live record.

The reconciliation compares item counts and rand values per category with
the workbook; every difference must be explained before going on. A mistake
found after this is corrected with the count screen or an adjustment, never a
second import.

The import also keeps what it learnt (ADR-048): each item's workbook Product
IDs, each spelling of a place, packs (an item counted in tins is kept in l,
its count multiplied by the pack size and its price divided by it), and every
default it applied: negative stock taken as 0, the price chosen when two conflict, an
item put in "To be placed" and the rest. Those defaults are listed on **Data
to check** (Operations) for the store controller, counted on the Dashboard,
and closed one by one as **Confirmed** or **Fixed** in the first weeks. They
don't stop go-live: the stock is already as the import says.

**10.6** In Settings → Inventory, set where project deliveries are booked, now
that the locations exist.

**10.7 Receipt confirmation.** Set any PIN still noted from 7.4 (Recipients),
then check receipt confirmation is on **Required** (Settings → Inventory).
Agree one rule with the store staff: a Stores issue or a tool loan is handed
over only while the hand-over step is on screen, so the person collecting
confirms there and then. A slip confirmed later from Movements is the
exception, not the habit. Project material has no hand-over step: the
Workshop Manager's approval is its slip's confirmation (ADR-043).

Open the store: from this moment every entry goes into the app.

**10.8** Save the workbook read-only with the go-live date in its name. No
further entries.

**10.9** Take a backup: `docker compose run --rm backup now`.

- [ ] Count done, dry run clean, mapping reviewed
- [ ] Backup before the import
- [ ] Import applied, reconciled, checks clean
- [ ] Project delivery location set
- [ ] Every PIN set, receipt confirmation on Required, hand-over rule agreed with the store
- [ ] Workbook archived, backup after

---

## Part 11 — Looking after it

| When | Who | What |
|---|---|---|
| Every working day | Admin | Glance at the Dashboard: a **Backups**, **Stock check** or **Admins** card means something needs doing |
| Every week | Admin | `docker compose ps` all running; `df -h /mnt/backup` has room |
| Every week | Store controller | Dashboard **Slips not confirmed** counts the last 30 days only: open it from the card, then set an earlier start date in Movements → Issued stock → **Not confirmed** to see older ones. Have each person confirm their slip, or ask why not. **Disputed slips**: check each one, reverse any line that was wrong, then have the person confirm the lines that remain. It stays on the Dashboard until then, or until every line is reversed. A slip that stays unconfirmed is still issued stock: the question is who took it, not whether the stock is there |
| Every week, until none are left | Store controller | Dashboard **Data to check**: work through the defaults the import took, putting each right from its link (Count stock, the item, Locations) or confirming it was right (ADR-048) |
| At each month close | Admin | Settings → Data & backup says the stock figures add up (the server checks once a day, ADR-047); note it with the close |
| Every three months | Admin, then the owner | Restore test (8.3, second command); the owner signs it off under Settings → Data & backup |
| Every year, before it lapses | Admin | Renew the backup service's Azure access: `ACCOUNT=<name> RG=rg-afrinov-backups bash backup/azure-setup.sh renew` |
| Monthly | Admin | `sudo apt update && sudo apt -y upgrade`, then `sudo reboot` if asked; the containers start again on their own |

### Installing a new version

**The first time you install a version with the stock floor (ADR-047)**,
check before `git checkout` that no balance is already below zero: that
version refuses to install over one, and its API then doesn't start.

```sh
cd /opt/afrinov/afrinov-platform/apps/backend
docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT m.sku, l.name AS location, b.held_for_project, b.quantity FROM inventory_balances b JOIN materials m ON m.id = b.material_id JOIN locations l ON l.id = b.location_id WHERE b.quantity < 0"'
```

No rows: go ahead with the steps below. Any rows: correct each with an adjustment (Found, with a
note) in the version still running, then run it again.

```sh
cd /opt/afrinov/afrinov-platform/apps/backend
docker compose run --rm backup now                  # a backup before every change
cd /opt/afrinov && git fetch && git checkout <new commit or tag>
cd afrinov-platform && npm ci
cd apps/backend && docker compose up -d --build     # applies new migrations on start
docker compose logs backend | tail -30
cd /opt/afrinov/afrinov-platform && npm run build --workspace=@afrinov/frontend
sudo rsync -a --delete apps/frontend/dist/ /srv/afrinov/frontend/
```

Then sign in and open Stock and Movements. Migrations only go forward: going
back to an older version across a database change means restoring the backup
taken first (`backup-and-recovery.md`, "Restoring in earnest").

### When something goes wrong

| What you see | What to do |
|---|---|
| Someone forgot their password | The other Admin sets a temporary one (Settings → Users → Temporary password) |
| Every Admin is locked out | On the server: put a new `SEED_ADMIN_PASSWORD` in `.env`, then `npm run db:rotate-admin --workspace=@afrinov/backend` (resets `admin@afrinov.local` only) |
| A worker forgot their counter PIN, or it locked after too many wrong tries | Post the slip while they are at the counter; on the hand-over step they confirm with a signature, or a photo of the signed paper slip, instead of the PIN, and then take the goods. Then, in Recipients, **Unlock** the PIN (locked) or **Reset** it so they set a new one (forgotten). An unlock badge that keeps growing means someone is guessing: check the activity log |
| "Too many sign-in attempts" | Wait 15 minutes, or an Admin sets a temporary password for that account |
| The site doesn't load | `docker compose ps`; `sudo systemctl status nginx`; `docker compose logs backend` |
| Dashboard: backups failed or late | Settings → Data & backup shows the reason; `docker compose logs backup` |
| The server is lost | A new server through Parts 1 to 6, then `backup-and-recovery.md`, "Restoring in earnest", from the newest off-site copy |
| After an update the backend stops with "balance(s) below zero, which BR-009 forbids" | Only a database that already held a balance below zero (a pilot copy, say) stops here. Nothing was changed, and the message names the balances. The new version's API can't start, and the previous version won't either until the failed record is cleared, so from `apps/backend`: (1) `npx prisma migrate resolve --rolled-back 20260101000073_stock_floor`; (2) go back to the previous version: `git checkout <the commit you came from>`, `npm ci`, `docker compose up -d --build`. No restore is needed, as the migration changed nothing; (3) in the app, correct each named balance with an adjustment (Found, with a note); (4) run the check under "Installing a new version" until it shows no rows; (5) install the new version again. The Prisma steps were followed end to end on a test database on 2026-11-24 |
| Dashboard: **Stock check** says figures don't add up | Settings → Data & backup lists them (`npm run check:issued-stock` lists every one). Nothing is lost: the movements are all there, but a stored balance differs from them. Report it as a defect with the list; don't correct it by hand until the cause is known. The card clears after the next daily check finds everything adding up |
| Dashboard: **Stock check** late or failed | `docker compose logs backend \| grep stock-check-failed`; the check tries again each hour. Late with no failure logged means the backend hasn't been running |
| The log shows "Stock floor constraint refused a movement" | The person was told there wasn't enough stock and nothing was saved, but a code path skipped its own check: report it as a defect with the request id. Stock is still correct |
| The stock floor constraint has to come off | `npx prisma db execute --file prisma/rollbacks/20260101000073_stock_floor.sql` (changes no data). Put it back with `npx prisma db execute --file prisma/migrations/20260101000073_stock_floor/migration.sql`; until then `check:issued-stock` reports it missing |

## Evidence
- `afrinov-platform/apps/backend/docker-compose.yml`, `docker-compose.prod.yml` — the stack and its production ports
- `afrinov-platform/apps/backend/Dockerfile`, `backup/Dockerfile`
- `afrinov-platform/apps/backend/src/db/seed-plan.ts` — what the seed loads
- `afrinov-platform/apps/backend/src/shared/config.ts` — required settings, `TRUST_PROXY`
- `afrinov-platform/apps/backend/scripts/import-workbook.ts` — the import's dry run, `--apply` and `--reconcile`
- `afrinov-platform/apps/frontend/.env.example` — the build refuses demo mode
- `afrinov-docs/docs/12-operations/reverse-proxy.md`, `backup-and-recovery.md`
- `workbook-replacement-roadmap.md` — Cutover and go-live
