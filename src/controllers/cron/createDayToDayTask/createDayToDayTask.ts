// Import Sequelize ORM
import Sequelize from "sequelize";
import { activityLog, cronPrivileges } from "../../../database/models";
import moment from "moment";
import cronJobLog from "../../../database/models/cronJobLog";
import client from "../../../database/pgDatabaseForMaster";
import AzureRedis from "../../../services/redis";
const nodemailer = require("nodemailer");
import { generateFailureEmailTemplate } from "../../../services/mailService";
import reconTaskCreate from "../../utils/taskCreate";
import reconTaskCreateForDmo from "../reconTaskCreateControllerForDMO/index";
import { createProfiler } from "../../../helpers/profilingHelper";

// Client is auto-connected via createPgClient helper
// No need to manually check connection status

// Initialize Sequelize Operators
const Op = Sequelize.Op;

// Define the CronJobController class
class CronJobController {
  constructor() { }

  // Cron activity Truncate
  public async activityTruncate() {
    const jobName = "Monthly Activity Log Cleanup";
    const apiEndpoint = "/api/cron/activityTruncate";
    const startTime = new Date();

    let cronLogEntry;

    try {
      cronLogEntry = await cronJobLog.create({
        jobName,
        apiEndpoint,
        status: "In Progress",
        startTime,
      });

      const oneMonthAgo = moment().subtract(1, "month").toDate();
      // console.log(oneMonthAgo, "oneMonthAgo");

      const deletedCount = await activityLog.destroy({
        where: {
          createdAt: {
            [Op.lt]: oneMonthAgo,
          },
        },
      });

      const endTime = new Date();
      const executionTime = `${(endTime.getTime() - startTime.getTime()) / 1000
        } seconds`;

      await cronLogEntry.update({
        status: "Completed",
        endTime,
        executionTime,
        responseMessage: `Deleted ${deletedCount} records older than ${oneMonthAgo}.`,
      });

      // console.log(`Deleted ${deletedCount} records older than ${oneMonthAgo}.`);
      return { success: true, message: "Truncate Successful" };
    } catch (err: any) {
      if (cronLogEntry) {
        await cronLogEntry.update({
          status: "Failed",
          endTime: new Date(),
          responseMessage: err.message,
        });
      }
      console.error("Error in activityTruncate:", err.message);
      return { success: false, message: err.message };
    }
  }

  createDayToDayTask = async (req: any, res: any) => {
    const profiler = createProfiler("createDayToDayTask");
    const redis = new AzureRedis();
    let cronLockAcquired = false;
    const cronStartTime = new Date();
    let cronLogEntry: any;

    try {
      cronLogEntry = await cronJobLog.create({
        jobName: "createDayToDayTask",
        apiEndpoint: "/api/v1/recon/createDayToDayTask",
        status: "In Progress",
        startTime: cronStartTime,
      });

      const step1Start = Date.now();
      const cronPrivilege = await cronPrivileges.findOne({
        attributes: ["isActive"],
        where: { id: 2 },
      });
      const mode = process.env.MODE;
      if (mode !== "DEV" && (!cronPrivilege || !cronPrivilege.dataValues.isActive)) {
        return res.json({ status: false, message: "Cron job is not active" });
      }
      profiler.recordStep("step1_privilegeCheck", Date.now() - step1Start);

      const step2Start = Date.now();
      const getResult = await client.query(
        `
            SELECT *
            FROM masterschema."acquirerOnboardings" 
            WHERE "isActive" = $1;
            `,
        [true]
      );
      profiler.recordStep("step2_fetchAcquirers", Date.now() - step2Start);
      profiler.addData("acquirerCount", getResult.rows.length);

      if (getResult.rows.length === 0) {
        return res.json({
          status: false,
          message: "Can't get acquirerOnboardings details",
        });
      }

      const step3Start = Date.now();
      const manualLockCheck = await redis.checkIfAnyManualTaskLocked();
      if (!manualLockCheck?.status) {
        profiler.recordStep("step3_redisLock", Date.now() - step3Start);
        return res.json({
          status: true,
          message:
            manualLockCheck.message ||
            "Cron skipped: a manual task update is already in progress.",
        });
      }

      const getRedisResult = await redis.setRedisKeyForTaskProcess("cron");
      profiler.recordStep("step3_redisLock", Date.now() - step3Start);
      if (!getRedisResult?.status) {
        return res.json({
          status: true,
          message: "The Cron is cancel because of there have already run another Cron",
        });
      }
      cronLockAcquired = true;

      const step4Start = Date.now();
      const dedupeProductRuns = new Set<string>();
      const acquirerDetails: any[] = [];
      let totalTaskCount = 0;
      let totalFailedTaskCount = 0;
      let totalSkippedTaskCount = 0;

      for (const row of getResult.rows) {
        const acquirerStartTime = Date.now();
        const { acquirerName } = row;
        let acquirerTaskCount = 0;

        const query = `
          SELECT 
            a."acquirerName",
            app."productId",
            p.*
          FROM 
            masterschema."acquirerOnboardings" a
          LEFT JOIN masterschema."acquirerProductPricings" app
            ON app."acquirerId" = a."id" AND app."productParentId" IS NULL   
          LEFT JOIN masterschema."products" p
            ON app."productId" = p."id"
          WHERE 
            a."isActive" = true
            AND app."isActive" = true
            AND a."acquirerName" = $1
            AND a."status" = 3 
            AND p."productType" = 2;
        `;

        try {
          const getProductResult = await client.query(query, [acquirerName]);
          for (const productRow of getProductResult.rows) {
            const uniqueKey = `${productRow.acquirerName}-${productRow.productName}`;
            if (dedupeProductRuns.has(uniqueKey)) continue;
            if (!productRow.acquirerName || !productRow.productName) continue;
            dedupeProductRuns.add(uniqueKey);

            const taskResult =
              productRow.productName === "UPI/OFFLINE"
                ? await reconTaskCreateForDmo.createTask(
                  productRow.acquirerName,
                  productRow.productName,
                  0,
                  "cron"
                )
                : await reconTaskCreate.createTask(
                  productRow.acquirerName,
                  productRow.productName,
                  0,
                  "cron"
                );

            if (taskResult?.success || taskResult?.status) {
              acquirerTaskCount++;
              totalTaskCount++;
            } else {
              const errorMessage = taskResult?.message || "Task creation failed";
              if (errorMessage.toString().toLowerCase().includes("no transactions")) {
                totalSkippedTaskCount++;
              } else {
                totalFailedTaskCount++;
              }
              acquirerDetails.push({
                acquirerName,
                productName: productRow.productName,
                error: errorMessage,
              });
            }
          }

          acquirerDetails.push({
            acquirerName,
            productsProcessed: getProductResult.rows.length,
            tasksCreated: acquirerTaskCount,
            processingTime: Date.now() - acquirerStartTime,
          });
        } catch (error: any) {
          totalFailedTaskCount++;
          acquirerDetails.push({
            acquirerName,
            error: error.message,
            processingTime: Date.now() - acquirerStartTime,
          });
        }
      }

      profiler.recordStep("step4_processAcquirers", Date.now() - step4Start);
      profiler.addData("step4_acquirerDetails", acquirerDetails);
      profiler.addData("taskCount", totalTaskCount);
      profiler.addData("failedTaskCount", totalFailedTaskCount);
      profiler.addData("skippedTaskCount", totalSkippedTaskCount);
      profiler.logSuccess();

      const profileSummary = profiler.getSummary();
      if (cronLogEntry) {
        await cronLogEntry.update({
          status: totalFailedTaskCount > 0 ? "Failed" : "Completed",
          endTime: new Date(),
          executionTime: `${(Date.now() - cronStartTime.getTime()) / 1000} seconds`,
          responseMessage: `Success: ${totalTaskCount}, Failed: ${totalFailedTaskCount}, Skipped: ${totalSkippedTaskCount}`,
        });
      }

      return res.json({
        status: totalFailedTaskCount === 0,
        message:
          totalFailedTaskCount > 0
            ? "createDayToDayTask completed with partial failures"
            : "success call create task",
        profile: {
          totalTime: profileSummary.totalTime,
          acquirerCount: profileSummary.acquirerCount,
          taskCount: profileSummary.taskCount,
          failedTaskCount: totalFailedTaskCount,
          skippedTaskCount: totalSkippedTaskCount,
        },
      });
    } catch (error: any) {
      profiler.logError(error);
      if (cronLogEntry) {
        await cronLogEntry.update({
          status: "Failed",
          endTime: new Date(),
          executionTime: `${(Date.now() - cronStartTime.getTime()) / 1000} seconds`,
          responseMessage: error?.message || "Unhandled error during createDayToDayTask",
        });
      }
      return res.json({ status: false, message: error.message });
    } finally {
      if (cronLockAcquired) {
        const step5Start = Date.now();
        try {
          await redis.deleteKeyFromRedis("task-updating-cron");
        } catch (releaseError: any) {
          console.error(
            "Failed to release cron Redis lock (task-updating-cron):",
            releaseError?.message || releaseError
          );
        }
        profiler.recordStep("step5_cleanup", Date.now() - step5Start);
      }
    }
  };

  emailTemplate = async (errorDetails: any) => {
    const transporter = nodemailer.createTransport({
      host: process.env.smtphost,
      port: Number(process.env.smtpport),
      secure: false,
      auth: {
        user: process.env.smtpuser,
        pass: process.env.smtppass,
      },
      tls: {
        rejectUnauthorized: false,
      },
    });

    // Send email alert on failure

    const emailTemplate = generateFailureEmailTemplate(errorDetails);

    const mailOptions = {
      from: process.env.smtpuser,
      to: "arunachalamuthumariappan@uitoux.in",
      cc: "arunachalamuthumariappan@uitoux.in",
      subject: "Critical Failure in Reconciliation Cron Job",
      text: "A critical error occurred during the reconciliation cron job. Please check the email for details.",
      html: emailTemplate,
    };
    try {
      await transporter.sendMail(mailOptions);
    } catch (emailError) { }
  };
}
// Create an instance of CronJobController
const cronJobController = new CronJobController();
export default cronJobController; // Export the instance
