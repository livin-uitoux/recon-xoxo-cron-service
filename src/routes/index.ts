import bodyParser from "body-parser";
import { Router } from "express";
import transactionRoute from "./transactionRoute";
import taskAndException from './taskAndException'
import inProgressCron from "./inProgressCron";
const jsonParser = bodyParser.json({ limit: "350mb" }); // Updated to support 300MB file uploads

const router = Router();

router.get('/',(req:any,res:any) => {
const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
console.log(timeZone,'timeZone ...'); // e.g., "Asia/Kolkata"
res.json({status:'success',message:'welcome ...',timeZone})
})

// Routes - Only Cron-related APIs
router.use("/recon", jsonParser, taskAndException) // Task and Exception APIs
router.use("/fileRoute", jsonParser, transactionRoute) // Transaction APIs
router.use("/cron", jsonParser, inProgressCron) // InProgress Cron APIs

// Middleware: File Upload Handler
export default router;
