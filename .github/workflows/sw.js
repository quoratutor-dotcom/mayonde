# Render blueprint — https://render.com/docs/blueprint-spec
#
# Deploy: push this repo to GitHub/GitLab, then in Render choose
# "New > Blueprint" and point it at the repo. Render reads this file and
# provisions both services automatically. You can also just create a
# single "Web Service" by hand pointed at backend/ with build command
# "npm install" and start command "npm start" — this file just automates
# that same thing plus a real managed Postgres database.
#
# Render gives every web service a persistent-enough filesystem for the
# life of a single instance, but it is NOT preserved across deploys —
# configure S3_BUCKET (see backend/.env.example) for uploaded files to
# actually survive a redeploy.
services:
  - type: web
    name: zitmap-tutorials
    runtime: node
    rootDir: backend
    buildCommand: npm install
    startCommand: npm start
    healthCheckPath: /api/health
    envVars:
      - key: NODE_ENV
        value: production
      - key: DATABASE_URL
        fromDatabase:
          name: zitmap-tutorials-db
          property: connectionString
      - key: PGSSL
        value: require
      - key: JWT_SECRET
        generateValue: true
      - key: DEFAULT_ADMIN_EMAIL
        value: admin@zitmap.com
      - key: DEFAULT_ADMIN_PASSWORD
        generateValue: true
      - key: ALLOWED_ORIGINS
        value: "" # set to your real frontend origin(s) once you know the deployed URL
      - key: FRONTEND_URL
        value: "" # set to this same service's public URL once Render assigns it
      # Optional — leave unset to use local disk (fine on Render as long as
      # you understand it resets on every redeploy); set these for real
      # persistent S3-compatible storage instead. See backend/.env.example.
      # - key: S3_BUCKET
      # - key: S3_REGION
      # - key: S3_ACCESS_KEY_ID
      # - key: S3_SECRET_ACCESS_KEY
      # Optional — real outgoing email; see backend/.env.example for
      # provider-specific values. Omit entirely to run in safe dev-mode
      # email capture (viewable via the admin Email Outbox screen).
      # - key: SMTP_HOST
      # - key: SMTP_PORT
      # - key: SMTP_USER
      # - key: SMTP_PASS
      # - key: EMAIL_FROM

databases:
  - name: zitmap-tutorials-db
    plan: free
    databaseName: zitmap
    user: zitmap
