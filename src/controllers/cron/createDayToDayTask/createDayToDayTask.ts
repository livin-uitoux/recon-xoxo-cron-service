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
    // Initialize profiling using common profiling helper
    const profiler = createProfiler('createDayToDayTask');

    try {
      // Step 1: Check cron privilege
      const step1Start = Date.now();
      const cronPrivilege = await cronPrivileges.findOne({
        attributes: ["isActive"],
        where: {
          id: 2,
        },
      });
      const mode = process.env.MODE;
      if (mode !== 'DEV') {
        if (!cronPrivilege || !cronPrivilege.dataValues.isActive) {
          return res.json({
            status: false,
            message: "Cron job is not active",
          });
        }
      }
      profiler.recordStep('step1_privilegeCheck', Date.now() - step1Start);

      // Step 2: Fetch active acquirers
      const step2Start = Date.now();
      const isActive = true;
      const checkBankName: any = [];
      const getResult = await client.query(
        `
            SELECT *
            FROM masterschema."acquirerOnboardings" 
            WHERE "isActive" = $1;
            `,
        [isActive]
      );
      profiler.recordStep('step2_fetchAcquirers', Date.now() - step2Start);
      profiler.addData('acquirerCount', getResult.rows.length);

      if (getResult.rows.length == 0) {
        return res.json({
          status: false,
          message: "Can't get acquirerOnboardings details",
        });
      }

      // Step 3: Acquire Redis lock
      const step3Start = Date.now();
      const redis = new AzureRedis();
      const getRedisResult = await redis.setRedisKeyForTaskProcess(`cron`);
      profiler.recordStep('step3_redisLock', Date.now() - step3Start);

      if (!getRedisResult?.status) {
        return res.json({
          status: true,
          message: "The Cron is cancel because of there have already run another Cron",
        });
      }

      // Step 4: Process each acquirer
      const step4Start = Date.now();
      const acquirerDetails: any[] = [];
      let totalTaskCount = 0;

      for (let index = 0; index < getResult.rows.length; index++) {
        const acquirerStartTime = Date.now();
        const { acquirerName } = getResult.rows[index];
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

          if (getProductResult.rows.length > 0) {
            for (let i = 0; i < getProductResult.rows.length; i++) {
              const uniqueKey = `${getProductResult.rows[i].acquirerName}-${getProductResult.rows[i].productName}`;
              
              if (!checkBankName.includes(uniqueKey)) {
                if (
                  getProductResult.rows[i].acquirerName &&
                  getProductResult.rows[i].productName
                ) {
                  checkBankName.push(uniqueKey);
                  await reconTaskCreate.createTask(
                    getProductResult.rows[i].acquirerName,
                    getProductResult.rows[i].productName,
                    0,
                    "cron"
                  );
                  acquirerTaskCount++;
                  totalTaskCount++;
                }
              }
            }
          }

          acquirerDetails.push({
            acquirerName,
            productsProcessed: getProductResult.rows.length,
            tasksCreated: acquirerTaskCount,
            processingTime: Date.now() - acquirerStartTime,
          });
        } catch (error: any) {
          acquirerDetails.push({
            acquirerName,
            error: error.message,
            processingTime: Date.now() - acquirerStartTime,
          });
        }
      }
      profiler.recordStep('step4_processAcquirers', Date.now() - step4Start);
      profiler.addData('step4_acquirerDetails', acquirerDetails);
      profiler.addData('taskCount', totalTaskCount);

      // Step 5: Cleanup Redis lock
      const step5Start = Date.now();
      await redis.deleteKeyFromRedis(`task-updating-cron`);
      profiler.recordStep('step5_cleanup', Date.now() - step5Start);

      // Log success summary using profiling helper
      profiler.logSuccess();

      const profileSummary = profiler.getSummary();
      return res.json({ 
        status: true, 
        message: "success call create task",
        profile: {
          totalTime: profileSummary.totalTime,
          acquirerCount: profileSummary.acquirerCount,
          taskCount: profileSummary.taskCount,
        }
      });
    } catch (error: any) {
      // Log error summary using profiling helper
      profiler.logError(error);
      return res.json({ status: false, message: error.message });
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
