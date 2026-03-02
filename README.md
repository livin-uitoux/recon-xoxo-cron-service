# Recon XOXO Cron Service

The Recon XOXO Cron Service is a dedicated service for handling Cron-related APIs and scheduled tasks in the CAMSPay Recon system. This service focuses exclusively on automated reconciliation processes, transaction fetching, exception handling, and scheduled task management.

## 📋 Table of Contents

- [Overview](#overview)
- [Prerequisites](#prerequisites)
- [Installation](#installation)
- [Configuration](#configuration)
- [Database Setup](#database-setup)
- [Running the Service](#running-the-service)
- [Code Quality](#code-quality)
- [Project Structure](#project-structure)
- [API Endpoints](#api-endpoints)
- [Docker Deployment](#docker-deployment)
- [Troubleshooting](#troubleshooting)

## 🎯 Overview

The Recon XOXO Cron Service provides:

- **Scheduled Task Management**: Create and manage daily reconciliation tasks
- **Transaction Fetching**: Automated fetching of CamsPay transactions from multiple databases
- **Exception Handling**: Process and handle transaction exceptions
- **InProgress Transaction Management**: Move in-progress transactions to captured status
- **Cron Job Execution**: Direct and non-direct transaction processing cron jobs
- **Monitoring**: Heap memory monitoring and email notifications

## 📦 Prerequisites

Before setting up the Recon XOXO Cron Service, ensure you have:

- **Node.js**: Version 18.x or higher
- **npm**: Version 9.x or higher
- **PostgreSQL**: Version 12.x or higher
- **Redis**: (Optional) For caching and job queues
- **Azure Storage Account**: For file storage (optional)
- **Email Service**: SMTP configuration for notifications

## 🚀 Installation

### 1. Clone the Repository

```bash
git clone <repository-url>
cd CAMSPay/recon-xoxo-cron-service
```

### 2. Install Dependencies

```bash
npm install
```

### 3. Build the Project

```bash
npm run build
```

This compiles TypeScript files to JavaScript in the `build/` directory.

## ⚙️ Configuration

### Environment Variables

Create a `.env` file in the root directory:

```env
# Server Configuration
PORT=4006
NODE_ENV=development
MODE=DEV
DOCKER=DEV

# Database Configuration (XOXO Schema)
database_1=camspay_xoxo
user=postgres
password=your_password
host=localhost
db_port=5432

# Master Database Configuration (for cross-service queries)
masterdatabase=camspay_master
user_2=postgres
password_2=your_password
host_2=localhost
db_port_2=5432

# Report Database Configuration (for cross-service queries)
reportdatabase=camspay_report
user_3=postgres
password_3=your_password
host_3=localhost
db_port_3=5432

# JWT Configuration
JWT_SECRET=your_jwt_secret_key_here
JWT_EXPIRES_IN=24h

# Encryption Configuration
ENCRYPT_SECRET_KEY=your_encryption_secret_key_here

# Redis Configuration (Optional - for BullMQ)
REDIS_HOST=localhost
REDIS_PORT=6379
REDIS_PASSWORD=your_redis_password

# Azure Storage Configuration
AZURE_STORAGE_ACCOUNT_NAME=your_storage_account
AZURE_STORAGE_ACCOUNT_KEY=your_storage_key
CONTAINER_NAME=recon-files

# Email Configuration (Nodemailer)
smtphost=smtp.gmail.com
smtpport=587
smtpuser=your_email@gmail.com
smtppass=your_app_password

# Emergency Email Configuration
EMERGENCY_EMAIL=["admin@example.com"]
EMERGENCY_EMAIL1=["admin@example.com"]

# Transaction Processing Configuration
TRXN_INTERVAL_TO_GET=5 day
TRANSACTION_CUT_OFF=14:00
STAND_TIME=14:00
TRANSACTION_CREATE_VOLUME=1000
CRON_TIMING=60
BATCH_SIZE=1000

# InProgress Cron Configuration
CHECK_COLUMN_NAME_FOR_INPROGRESS=["status","transaction_status"]
DAYS_OF_INTERVAL=3 days

# Product and Network Configuration
PRODUCT_CARD_NETWORK_CHECK=[{"productId":1,"network":"VISA"}]
TABLE_CHECK_FOR_AMC_CODE=[{"table":"transactions","prefix":"txn"}]

# CORS Configuration
ALLOWED_ORIGINS=http://localhost:5173,http://localhost:5176,https://recon.uitoux.in

# Logging
LOG_LEVEL=info
LOG_DIR=./logs
```

### Important Notes:

- **MODE**: Set to `DEV` for local development, `PROD` for production
- **DOCKER**: Set to `DEV` when running locally, leave unset or set to `PROD` for Docker/production
- **Database Schema**: The service uses `xoxoschema` for all tables
- **Cross-Service Databases**: The service connects to `camspay_master` and `camspay_report` databases for cross-service queries

## 🗄️ Database Setup

### 1. Create Database

```sql
-- Connect to PostgreSQL as superuser
psql -U postgres

-- Create xoxo database
CREATE DATABASE camspay_xoxo;

-- Grant privileges
GRANT ALL PRIVILEGES ON DATABASE camspay_xoxo TO postgres;
```

### 2. Create Schema

```sql
-- Connect to camspay_xoxo database
\c camspay_xoxo

-- Create xoxoschema
CREATE SCHEMA IF NOT EXISTS xoxoschema;

-- Grant privileges on schema
GRANT ALL ON SCHEMA xoxoschema TO postgres;
```

### 3. Run Migrations

```bash
# Install Sequelize CLI globally (if not already installed)
npm install -g sequelize-cli

# Run migrations
npx sequelize-cli db:migrate --config src/database/sequelize.json --env development

# Check migration status
npx sequelize-cli db:migrate:status --config src/database/sequelize.json --env development
```

## 🏃 Running the Service

### Development Mode

```bash
npm run dev
```

This command:
1. Compiles TypeScript to JavaScript
2. Starts the server with nodemon (auto-reload on file changes)
3. Server runs on port 4006 (or PORT from .env)

### Production Mode

```bash
# Build first
npm run build

# Start the service
npm start
```

### Using PM2

```bash
# Start with PM2
pm2 start pm2.config.js

# View logs
pm2 logs recon-xoxo-cron-service

# Stop service
pm2 stop recon-xoxo-cron-service

# Restart service
pm2 restart recon-xoxo-cron-service
```

## 🔍 Code Quality

### ESLint

The service uses ESLint for code quality checks:

```bash
# Run ESLint
npm run lint

# Fix auto-fixable issues
npm run lint:fix

# Check with zero warnings tolerance
npm run lint:check
```

## 📁 Project Structure

```
recon-xoxo-cron-service/
├── src/
│   ├── config/                    # Configuration files
│   │   └── config.json
│   │
│   ├── controllers/              # Request handlers
│   │   ├── cron/                 # Cron-related controllers
│   │   │   ├── createDayToDayTask/
│   │   │   │   └── createDayToDayTask.ts
│   │   │   ├── exception/
│   │   │   │   └── transactionExceptions.ts
│   │   │   ├── fetchAllCamsPayTransactions/
│   │   │   │   └── fetchAllCamsPayTransactions.ts
│   │   │   └── inProgressCron/
│   │   │       ├── inProgressCronDirect.ts
│   │   │       ├── inProgressCronNonDirect.ts
│   │   │       └── inProgressToCaptured.ts
│   │   └── utils/                # Shared utility controllers
│   │       ├── acquirerCheck.ts
│   │       ├── errorStore.ts
│   │       ├── getTemplate.ts
│   │       ├── merchantAndSubbiller.ts
│   │       ├── reconRecord.ts
│   │       ├── taskCreate.ts
│   │       ├── taskLogs.ts
│   │       └── transactionReport.ts
│   │
│   ├── database/                  # Database configuration and models
│   │   ├── models/               # Sequelize models
│   │   │   ├── activityLogs.ts
│   │   │   ├── camspayMismatchLogs.ts
│   │   │   ├── cronExecutionLogs.ts
│   │   │   ├── cronJobForGetTrans.ts
│   │   │   ├── cronJobLog.ts
│   │   │   ├── cronPrivileges.ts
│   │   │   ├── disputesTransactions.ts
│   │   │   ├── errorLogs.ts
│   │   │   ├── exceptionTaskLogs.ts
│   │   │   ├── reconFileUpload.ts
│   │   │   ├── reconRecordDetails.ts
│   │   │   ├── reconXoxoApprovals.ts
│   │   │   ├── taskLog.ts
│   │   │   ├── temporaryTransactionDetails.ts
│   │   │   ├── transactionTracking.ts
│   │   │   └── transactionsDetails.ts
│   │   ├── migrations/            # Database migrations
│   │   ├── camsClientPG.ts       # Cams client database connection
│   │   ├── database.ts           # XOXO database connection
│   │   ├── dbClientResolver.ts   # Database client resolver
│   │   ├── pgDatabaseForMaster.ts # Master DB connection
│   │   └── pgDatabaseForReport.ts # Report DB connection
│   │
│   ├── routes/                    # Route definitions
│   │   ├── index.ts              # Main router
│   │   ├── taskAndException.ts   # Task and Exception APIs
│   │   ├── transactionRoute.ts   # Transaction APIs
│   │   └── inProgressCron.ts    # InProgress Cron APIs
│   │
│   ├── services/                  # Business logic services
│   │   ├── azureCloud.ts         # Azure Storage service
│   │   ├── azureLogService.ts    # Azure Log service
│   │   ├── mailService.ts        # Email service
│   │   └── redis.ts              # Redis service
│   │
│   ├── validations/               # Request validation schemas
│   │   ├── cron.validation.ts
│   │   ├── reconXoxo.validation.ts
│   │   └── taskManagement.validation.ts
│   │
│   ├── helpers/                   # Helper functions
│   │   ├── azureBlobHelper.ts
│   │   ├── dbConnectionHelper.ts
│   │   ├── fileValidationHelper.ts
│   │   ├── generalHelper.ts
│   │   ├── profilingHelper.ts
│   │   └── reconPricingCalculate.ts
│   │
│   ├── middlewares/               # Express middlewares
│   │   ├── authMiddleware.ts
│   │   └── validation.middleware.ts
│   │
│   ├── monitoring/                # Monitoring and alerting
│   │   ├── heapMonitor.ts        # Heap memory monitoring
│   │   └── sendEmail.ts          # Email notification service
│   │
│   ├── server.ts                  # Express app setup
│   └── index.ts                   # Application entry point
│
├── build/                         # Compiled JavaScript (generated)
├── package.json
├── tsconfig.json
├── eslint.config.mts              # ESLint configuration
├── nodemon.json                   # Nodemon configuration
└── Dockerfile                     # Docker configuration
```

## 📚 API Endpoints

### Task and Exception APIs (`/recon`)

#### Create Day To Day Task
- **Endpoint**: `POST /recon/createDayToDayTask`
- **Description**: Creates daily reconciliation tasks automatically
- **Controller**: `createDayToDayTask.ts`

#### Transaction Exceptions
- **Endpoint**: `POST /recon/transactionExceptions`
- **Description**: Handles transaction exceptions and creates exception tasks
- **Controller**: `transactionExceptions.ts`

### Transaction APIs (`/fileRoute`)

#### Fetch All CamsPay Transactions
- **Endpoint**: `POST /fileRoute/fetchAllCamsPayTransactions`
- **Description**: Fetches transactions from CamsPay master database
- **Controller**: `fetchAllCamsPayTransactions.ts`

#### InProgress To Captured
- **Endpoint**: `POST /fileRoute/InProgressToCaptured`
- **Description**: Moves in-progress transactions to captured status
- **Controller**: `inProgressToCaptured.ts`

### InProgress Cron APIs (`/cron`)

#### InProgress Cron Direct
- **Endpoint**: `POST /cron/inProgressCronDirect`
- **Description**: Processes direct transactions in in-progress status
- **Controller**: `inProgressCronDirect.ts`
- **Validation**: `validateInprogressCron`

#### InProgress Cron NonDirect
- **Endpoint**: `POST /cron/inProgressCronNonDirect`
- **Description**: Processes non-direct transactions in in-progress status
- **Controller**: `inProgressCronNonDirect.ts`
- **Validation**: `validateInprogressCron`

## 🐳 Docker Deployment

The service is container-ready and runs best inside Azure Container Apps or any container platform.

### 1. Prepare Environment Files

```bash
cp .env .env.docker

# Ensure Redis, PostgreSQL, and Azure resources are accessible
# Update DOCKER variable for container environment
```

### 2. Local Docker Build & Run

```bash
# Build image
docker build -t camspay/recon-xoxo-cron-service:latest .

# Run locally (port 4006)
docker run --name recon-xoxo-cron-service \
  --env-file .env.docker \
  -p 4006:4006 \
  camspay/recon-xoxo-cron-service:latest
```

### 3. Docker Compose (local stack with Redis & Postgres)

```yaml
version: "3.9"
services:
  recon-xoxo-cron-service:
    build: .
    env_file: .env.docker
    ports:
      - "4006:4006"
    depends_on:
      - postgres
      - redis
```

```bash
docker compose up --build
```

### 4. Publish to Azure Container Registry

```bash
az login
az acr login --name <acr-name>
docker tag camspay/recon-xoxo-cron-service:latest <acr-name>.azurecr.io/recon-xoxo-cron-service:latest
docker push <acr-name>.azurecr.io/recon-xoxo-cron-service:latest
```

### 5. Deploy to Azure Container Apps

```bash
az containerapp create \
  --name recon-xoxo-cron-service \
  --resource-group <rg-name> \
  --environment <aca-env> \
  --image <acr-name>.azurecr.io/recon-xoxo-cron-service:latest \
  --target-port 4006 \
  --ingress internal \
  --env-vars @.env.docker
```

> **Reminder:** Configure Redis, PostgreSQL connection strings to point to managed services accessible from the container environment.

## 🔄 Reset Procedures

### Complete Reset (Fresh Start)

```bash
# 1. Stop the service
pm2 stop recon-xoxo-cron-service
# OR if running directly
# Ctrl+C to stop

# 2. Backup database (IMPORTANT!)
pg_dump -U postgres -d camspay_xoxo > backup_xoxo_$(date +%Y%m%d_%H%M%S).sql

# 3. Remove node_modules and package-lock.json
rm -rf node_modules package-lock.json

# 4. Clear build directory
rm -rf build

# 5. Reinstall dependencies
npm install

# 6. Rebuild the project
npm run build

# 7. Restart the service
npm run dev
# OR with PM2
pm2 start pm2.config.js
```

### Reset Database Only

```bash
# WARNING: This will delete all data in xoxoschema!

# 1. Backup first
pg_dump -U postgres -d camspay_xoxo > backup_xoxo_$(date +%Y%m%d_%H%M%S).sql

# 2. Drop and recreate schema
psql -U postgres -d camspay_xoxo -c "DROP SCHEMA IF EXISTS xoxoschema CASCADE;"
psql -U postgres -d camspay_xoxo -c "CREATE SCHEMA xoxoschema;"

# 3. Run migrations
npx sequelize-cli db:migrate --config src/database/sequelize.json --env development
```

## 🔧 Available Scripts

| Command | Description |
|---------|-------------|
| `npm run build` | Compile TypeScript to JavaScript |
| `npm run dev` | Start development server with auto-reload |
| `npm start` | Start production server |
| `npm test` | Run test suite |
| `npm run clean` | Remove build artifacts and coverage |
| `npm run lint` | Run ESLint |
| `npm run lint:fix` | Fix ESLint issues automatically |
| `npm run lint:check` | Check ESLint with zero warnings tolerance |

## 🐛 Troubleshooting

### Common Issues

#### 1. Database Connection Errors

**Error**: `Connection refused` or `Connection timeout`

**Solution**:
- Verify PostgreSQL is running: `pg_isready`
- Check database credentials in `.env`
- Ensure database exists: `psql -U postgres -l | grep camspay_xoxo`
- Check network connectivity
- For Docker: Use `host.docker.internal` when `DOCKER=DEV`

#### 2. Redis Connection Errors

**Error**: `Redis connection failed` or `ECONNREFUSED`

**Solution**:
- Verify Redis is running: `redis-cli ping` (should return `PONG`)
- Check Redis credentials in `.env`
- Verify Redis port: `netstat -an | grep 6379`
- Check firewall settings
- Restart Redis: `redis-server`

#### 3. Memory Issues

**Error**: `Heap memory exceeded` or service crashes

**Solution**:
- Check heap monitor logs
- Review `heapMonitor.ts` configuration
- Increase container memory limits
- Check for memory leaks in transaction processing

#### 4. Email Notification Errors

**Error**: `Email sending failed`

**Solution**:
- Verify SMTP credentials in `.env`
- Check `EMERGENCY_EMAIL` and `EMERGENCY_EMAIL1` configuration
- Verify network connectivity to SMTP server
- Check email service logs

### Logs

Check application logs for detailed error information:
- Console output for development
- Log files in `logs/` directory for production
- PM2 logs: `pm2 logs recon-xoxo-cron-service`

## 🔐 Security Considerations

1. **Database Security**:
   - Use strong database passwords
   - Limit database user permissions
   - Enable SSL for database connections in production
   - Regularly backup databases

2. **Secrets Management**:
   - Never commit `.env` files to version control
   - Use Azure Key Vault for production secrets
   - Rotate encryption keys regularly

3. **API Security**:
   - Implement proper authentication middleware
   - Validate all input data
   - Use HTTPS in production

## 📝 Development Guidelines

1. **Cron Job Development**:
   - Always handle errors gracefully
   - Log all cron executions
   - Implement retry logic for failed operations
   - Monitor memory usage

2. **Database Operations**:
   - Use transactions for multi-step operations
   - Handle connection errors gracefully
   - Use connection pooling efficiently
   - Close database connections properly

3. **Error Handling**:
   - Log all errors with context
   - Return meaningful error messages
   - Handle edge cases
   - Implement retry logic for external services

4. **Code Quality**:
   - Run ESLint before committing: `npm run lint:check`
   - Follow TypeScript best practices
   - Write unit tests for new features
   - Keep controllers focused on single responsibilities

## 🔄 Database Migrations

### Creating a New Migration

```bash
npx sequelize-cli migration:generate --name migration-name --config src/database/sequelize.json
```

### Running Migrations

```bash
npx sequelize-cli db:migrate --config src/database/sequelize.json --env development
```

### Rolling Back Migrations

```bash
# Rollback last migration
npx sequelize-cli db:migrate:undo --config src/database/sequelize.json --env development

# Rollback to specific migration
npx sequelize-cli db:migrate:undo:all --to XXXXXXXXXXXXXX-migration-name.js --config src/database/sequelize.json --env development
```

## 📞 Support

For issues or questions:
- Check existing issues in the repository
- Review database migration logs
- Check application logs for errors
- Contact the development team

## 👥 Key Contacts

- **Project Manager**: Shankar Rajendran
- **Senior BackEnd Developer**: Livin M
- **Full Stack Developer**: Arunachalam

---

**Last Updated**: 2026-02-13
