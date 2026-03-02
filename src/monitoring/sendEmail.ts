
import nodemailer from "nodemailer";
import { Parser } from "json2csv";
import fs from "fs";
import path from "path";
const emergencyEmail = JSON.parse(process.env.EMERGENCY_EMAIL || "[]");
interface MailOptions {
  subject: string;
  text?: string;
  html?: string;
}
export async function  sendSuccessEmailWithCSV (
    transactions: any[],
    mailOptions: MailOptions
  ) {

    for (let index = 0; index < emergencyEmail.length; index++) {
      
        const email = emergencyEmail[index];
    if (!transactions || transactions.length === 0) return;
    // Step 1: Convert transactions to CSV
    const parser = new Parser();
    const csv = parser.parse(transactions);
    const filePath = path.join("/tmp", `error-${Date.now()}.csv`);
    fs.writeFileSync(filePath, csv);

    // Step 2: SMTP config from environment variables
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

    const mailInfo = {
      from: process.env.smtpuser,
      to: email,
      subject: mailOptions.subject,
      text:
        mailOptions.text ||
        "Please find the attached CSV of matched transactions.",
      // html:
      //   mailOptions.html ||
      //   "<p>Please find the attached CSV of matched transactions.</p>",
      attachments: [
        {
          filename: "error.csv",
          path: filePath,
        },
      ],
    };

    try {
      await transporter.sendMail(mailInfo);
      console.log("✅ Email sent successfully");
    } catch (error) {
      console.error("❌ Error sending email:", error);
    } finally {
      fs.unlinkSync(filePath); // Clean up temp file
    }
}
  }
