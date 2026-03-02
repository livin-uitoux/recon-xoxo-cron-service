import express from "express";
import morgan from "morgan";
import { sequelize } from "./database/database";
import routes from "./routes/index";
import compression from "compression";
import bodyParser from "body-parser";
import http from "http";
import cors from "cors";
import cron from "node-cron";
import moment from "moment";
import cronJobController from "./controllers/cron/createDayToDayTask/createDayToDayTask";

class AppService {
  public dbBootstraped = false;
  public esMigrated = false;
  public app: any;
  public port: any;
  public env: any;
  public server: any;

  constructor() {
    this.app = express();
    this.port = process.env.PORT;
    this.env = process.env.NODE_ENV;
    this.initializeApp();
    // this.initCronJobs();
  }

  public initializeApp() {
    this.app.use(cors({ origin: "*" }));
    this.app.use("/api/v1", routes);
    this.app.use(morgan("dev"));
    // Increase limits to support 300MB file uploads (350MB buffer for safety)
    this.app.use(express.json({ limit: "350mb" }));
    this.app.use(express.urlencoded({ extended: true, limit: "350mb" }));
    this.app.use(bodyParser.json({ limit: "350mb" }));
    this.app.use(bodyParser.urlencoded({ extended: true, limit: "350mb" }));
    console.log(1138 * 100);
  }

  // initializes the database
  public async initDB() {
    try {
      sequelize
        .sync({ alter: false, force: false })
        .then((data: any) => {
          this.dbBootstraped = true;
          console.log("connected master database");
        })
        .catch((err: any) => console.log(err));
    } catch (e: any) {
      console.log({
        message: e.message,
        stack: e.stack,
      });
      console.log("Error bootstraping the database.");
      this.app.set("HEALTH_STATUS", "DB_MIGRATION_FAILED");
      return Promise.reject(e);
    }
  }

  // Cron Jobs
  public async initCronJobs() {
    try {
      // Schedule the job to run at midnight on the 1st of every month
      const cronJob = cron.schedule("0 0 1 * *", async () => {
        console.log(`Running monthly cleanup job at ${moment().format()}`);
        await cronJobController.activityTruncate();
      });

      // Start the cron job
      cronJob.start();
      console.log("Monthly cleanup cron job initialized.");
    } catch (e: any) {
      console.error("Error initializing cron job:", e.message);
    }
  }

  // initializes the server
  public init() {
    console.log("Initializing backend-app");
    const { PORT, NODE_ENV } = process.env;

    // ENV Argument Checks
    if (!PORT || !NODE_ENV) {
      const msg =
        "Configuration Error: you must specify these ENV variables: PORT, NODE_ENV";
      console.log(msg);
      throw new Error(msg);
    }

    this.port = PORT;
    this.env = NODE_ENV;
  }

  // eslint-disable-next-line complexity
  public async start() {
    const DOCKER_HOST = "0.0.0.0";
    this.server = http.createServer(this.app);

    this.server.listen(this.port, DOCKER_HOST, (err: any) => {
      if (err) {
        this.app.set("HEALTH_STATUS", "SERVER_LISTEN_FAILED");
        throw err;
      }

      console.log(`Server started on http://${DOCKER_HOST}:${this.port}`);
    });

    if (!this.dbBootstraped) {
      await this.initDB();
    }

    this.app.set("HEALTH_STATUS", "READY");
    console.log("Initialization successful. Service is Ready.");

    // Shutdown Hook
    // process.on("SIGTERM", () => {
    //   this.stop();
    // });
    // process.on("unhandledRejection", (e: any) => {
    //   console.log({
    //     message: e.message,
    //     stack: e.stack,
    //   });
    //   console.log("Error due to unhandledRejection.");
    // });

    console.log("backend-svc: Server started!");
    return Promise.resolve();
  }

  /**
   * Closes the connection and exits with status code 0 after 3000 ms.
   * Sets HEALTH_STATUS to SHUTTING_DOWN while in progress
   *
   * @memberof Service
   */
  public stop() {
    console.log("Starting graceful shutdown...");
    this.app.set("HEALTH_STATUS", "SHUTTING_DOWN");

    // LoadingDock.readShutdown();

    setTimeout(() => {
      this.app.close(() => {
        console.log("Shutdown Complete.");
        process.exit(0);
      });
    }, 3000);
  }

  // Sets the compression filter
  public shouldCompress(req: any, res: any) {
    if (req.headers["x-no-compression"]) {
      // don't compress responses with this request header
      return false;
    }
    // fallback to standard filter function
    return compression.filter(req, res);
  }
}

// Global unhandled exception handler
import { sendSuccessEmailWithCSV } from './monitoring/sendEmail';
// Handle synchronous & thrown errors
process.on('uncaughtException', async (err) => {
  console.error('🧨 Caught by uncaughtException:', err.message);

  try {
    if (process.env.MODE != 'DEV')
      await sendSuccessEmailWithCSV(
        [{ error: err.message, stack: err.stack }],
        {
          subject: '[XOXO CRON FATAL] uncaughtException Occurred',
          text: 'Attached is the CSV with the fatal error details.',
        }
      );
    console.log('✅ uncaughtException email sent');
  } catch (emailError) {
    console.error('❌ Failed to send uncaughtException email:', emailError);
  }

  // Delay to allow I/O to flush
  setTimeout(() => {
    console.log('💥 Exiting after uncaughtException email');
    process.exit(1);
  }, 5000);
});

process.on('unhandledRejection', async (reason: any) => {
  const errorMsg =
    typeof reason === 'string' ? reason : reason?.message || 'Unknown rejection';

  try {
    if (process.env.MODE != 'DEV')
      await sendSuccessEmailWithCSV(
        [
          {
            error: errorMsg,
            stack: reason?.stack || 'No stack trace',
          },
        ],
        {
          subject: '[XOXO CRON FATAL] unhandledRejection',
          text: 'Attached is the CSV with rejection details.',
        }
      );
    console.log('✅ unhandledRejection email sent');
  } catch (emailError) {
    console.error('❌ Failed to send unhandledRejection email:', emailError);
  }

  // Delay before exit
  setTimeout(() => {
    console.log('💥 Exiting after unhandledRejection email');
    process.exit(1);
  }, 5000);
});

export default AppService;