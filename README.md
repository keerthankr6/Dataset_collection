# Class Face Data Collector

Next.js (Vercel) + Supabase (Postgres + private Storage) + MediaPipe face validation in the browser.
Students open one link, enter name / USN / email, tick consent, and take 20 guided photos
(7 front, 3 smile, 3 right, 3 left, 2 up, 2 down). Each photo is only captured when the face passes checks:
one face, centred, right size, eyes open, not blurry, not too dark/bright, correct head pose.

## 1. Supabase (5 min)
1. supabase.com -> New project.
2. SQL Editor -> paste `supabase/schema.sql` -> Run. (Creates the table, the 70-student cap and the private bucket.)
3. Project Settings -> API: copy the Project URL, the anon/publishable key and the service_role/secret key.

## 2. Run locally
```
npm install
copy .env.example .env.local      (Mac/Linux: cp .env.example .env.local)
# fill the 3 values in .env.local
npm run dev
```
Open http://localhost:3000 and test with your own face.

## 3. Deploy to Vercel
1. Push this folder to a GitHub repo (`.env.local` is git-ignored).
2. vercel.com -> Add New -> Project -> import the repo.
3. Add the same 3 environment variables, then Deploy.
4. Share the production URL (`https://your-project.vercel.app`) with your classmates.
   If it asks visitors to log in to Vercel: Project -> Settings -> Deployment Protection -> turn it off for production.

## 4. Download the dataset
```
npm run download
```
Creates `dataset/<USN>/01.jpg ... 20.jpg` and `dataset/students.csv`.

## Tuning
- Photo count/poses: `lib/config.js`. Strictness (blur, brightness, angles): top of `lib/faceChecks.js`.
- Keep the service-role key secret. Never put it in client code or share `.env.local`.
