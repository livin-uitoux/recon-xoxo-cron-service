import * as nodemailer from "nodemailer";
export const sendMail = async (mailOptions: any) => {
  const transporter = nodemailer.createTransport({
    host: process.env.smtphost,
    port: Number(process.env.smtpport),
    secure: false,
    auth: {
      user: process.env.smtpuser,
      pass: process.env.smtppass,
    },
    tls: {
      rejectUnauthorized: false
    }
  });

  const mailInfo = {
    from: process.env.smtpuser,
    to: mailOptions.email,
    subject: mailOptions.subject,
    text: mailOptions.text,
    html: mailOptions.html
  };

  // Send Password to the user email
  const sendMailResult = await transporter.sendMail(mailInfo);

  if (sendMailResult) {
    return true;
  } else {
    return false;
  }
}

// Function to generate email template
export const generateEmailTemplate = () => {
  return `
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Disputed Transactions Report</title>
        <style>
        /* General styles for body and container */
        body {
            font-family: Arial, sans-serif;
            color: #333;
            background-color: #f7f7f7;
            margin: 0;
            padding: 0;
            line-height: 1.6;
        }

        .email-container {
            background-color: #ffffff;
            width: 100%;
            max-width: 600px;
            margin: 0 auto;
            padding: 20px;
            border-radius: 8px;
            box-shadow: 0 4px 10px rgba(0, 0, 0, 0.1);
            overflow: hidden;
        }

        .email-header {
            text-align: center;
            margin-bottom: 20px;
        }

        .email-header h1 {
            color: #0044cc;
            font-size: 26px;
            margin-bottom: 10px;
        }

        .email-header p {
            font-size: 16px;
            color: #777;
        }

        /* Email body */
        .email-body {
            padding: 10px;
            font-size: 16px;
            color: #333;
        }

        .email-body p {
            margin-bottom: 20px;
        }

        .email-footer {
            font-size: 12px;
            text-align: center;
            color: #888;
            padding: 20px 0;
            border-top: 1px solid #f2f2f2;
        }

        .email-footer a {
            color: #0044cc;
            text-decoration: none;
        }

        /* Button styles */
        .button {
            display: inline-block;
            padding: 12px 25px;
            background-color: #0044cc;
            color: white;
            text-decoration: none;
            font-weight: bold;
            border-radius: 5px;
            margin-top: 20px;
            text-align: center;
            border: 2px solid #0044cc;
            transition: background-color 0.3s ease, color 0.3s ease;
        }

        .button:hover {
            background-color: #003399;
            color: white;
        }

        /* Responsive styles */
        @media (max-width: 600px) {
            .email-container {
            padding: 15px;
            }

            .email-header h1 {
            font-size: 22px;
            }

            .email-body {
            font-size: 14px;
            }
        }
        </style>
    </head>
    <body>
        <div class="email-container">
        <div class="email-header">
            <h1>Disputed Transactions Report</h1>
            <p>Dear CAMSPay User,</p>
        </div>
        <div class="email-body">
            <p>We have generated a detailed report of the disputed transactions for your review. Please find the attached report in Excel format, which includes all the relevant details about the discrepancies.</p>
            
            <p>Kindly review the report at your earliest convenience. If you have any questions or need further assistance, feel free to reach out to us.</p>
            
            <p>Click the button below to download the report:</p>
            
        </div>
        <div class="email-footer">
            <p>Best Regards,</p>
            <p>CAMSPay Recon Team</p>
            <p>If you have any questions, contact us at <a href="mailto:support@uitoux.in">support@uitoux.in</a></p>
        </div>
        </div>
    </body>
    </html>
  `;
};

export const generateMismatchEmailTemplate = () => {
  return `
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Mismatched Transactions Report</title>
        <style>
        /* General styles for body and container */
        body {
            font-family: Arial, sans-serif;
            color: #333;
            background-color: #f7f7f7;
            margin: 0;
            padding: 0;
            line-height: 1.6;
        }

        .email-container {
            background-color: #ffffff;
            width: 100%;
            max-width: 600px;
            margin: 0 auto;
            padding: 20px;
            border-radius: 8px;
            box-shadow: 0 4px 10px rgba(0, 0, 0, 0.1);
            overflow: hidden;
        }

        .email-header {
            text-align: center;
            margin-bottom: 20px;
        }

        .email-header h1 {
            color: #e60000;
            font-size: 26px;
            margin-bottom: 10px;
        }

        .email-header p {
            font-size: 16px;
            color: #777;
        }

        /* Email body */
        .email-body {
            padding: 10px;
            font-size: 16px;
            color: #333;
        }

        .email-body p {
            margin-bottom: 20px;
        }

        .email-footer {
            font-size: 12px;
            text-align: center;
            color: #888;
            padding: 20px 0;
            border-top: 1px solid #f2f2f2;
        }

        .email-footer a {
            color: #e60000;
            text-decoration: none;
        }

        /* Button styles */
        .button {
            display: inline-block;
            padding: 12px 25px;
            background-color: #e60000;
            color: white;
            text-decoration: none;
            font-weight: bold;
            border-radius: 5px;
            margin-top: 20px;
            text-align: center;
            border: 2px solid #e60000;
            transition: background-color 0.3s ease, color 0.3s ease;
        }

        .button:hover {
            background-color: #cc0000;
            color: white;
        }

        /* Responsive styles */
        @media (max-width: 600px) {
            .email-container {
            padding: 15px;
            }

            .email-header h1 {
            font-size: 22px;
            }

            .email-body {
            font-size: 14px;
            }
        }
        </style>
    </head>
    <body>
        <div class="email-container">
        <div class="email-header">
            <h1>Mismatched Transactions Report</h1>
            <p>Dear CAMSPay User,</p>
        </div>
        <div class="email-body">
            <p>We have identified transactions with mismatched IDs during the reconciliation process. Please find the attached Excel report containing details of these discrepancies.</p>
            
            <p>The mismatched IDs include:
                <ul>
                    <li>Missing Merchant IDs</li>
                    <li>Missing Sub-Biller IDs</li>
                </ul>
            </p>
            
            <p>Kindly review the report and take appropriate actions to resolve the mismatches. For further assistance, feel free to reach out to us.</p>
            
            <p>Click the button below to download the report:</p>
            <a class="button" href="[Report_Download_URL]" target="_blank">Download Report</a>
        </div>
        <div class="email-footer">
            <p>Best Regards,</p>
            <p>CAMSPay Recon Team</p>
            <p>If you have any questions, contact us at <a href="mailto:support@uitoux.in">support@uitoux.in</a></p>
        </div>
        </div>
    </body>
    </html>
  `;
};


// Function to generate the email template for failure alerts
export const generateFailureEmailTemplate = (errorDetails: string) => {
  return `
    <!DOCTYPE html>
  <html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Email Template</title>
    <style>
      /* Global Styles */
      body {
        font-family: "Arial", sans-serif;
        margin: 0;
        padding: 0;
        background-color: #f4f7f9;
        color: #333;
        font-weight: 400;
      }

      /* Container Styles */
      .email-container {
            background-color: white;

            border-radius: 8px;

      }

      .card {
        background-color: #edf0f3;
        width: 100%;
        max-width: 600px;
        margin: 0 auto;
        padding: 40px 32px;
        border-radius: 8px;
        box-shadow: 0 4px 8px rgba(0, 0, 0, 0.1);
        
      }

      /* Header Styles */
      .email-header {
        text-align: center;
        padding-top: 32px;
      }

      .email-header h2 {
        color: #000000;
        font-size: 28px;
        font-weight: bold;
        margin: 0;
      }

      /* Danger Note */
      .danger-note {
        background-color: #FF00000A;
        color: #FF0000;
        padding: 12px;
        margin: 20px 0;
        border-left: 3px solid #FF0000;
        
        font-weight: 500;
        border-radius: 5px;
      }

      /* Body Content */
      .email-body {
        font-size: 16px;
        line-height: 1.6;
        margin-bottom: 20px;
        padding:0px 32px;
      }

      /* Error Details Box */
      .error-details {
        background-color: #f4f4f4;
        color: #333;
        padding: 15px;
        border-radius: 5px;
        font-family: monospace;
        white-space: pre-wrap;
        word-wrap: break-word;
        margin: 20px 0;
        border: 1px solid #ddd;
      }

      /* Footer Styles */
      .email-footer {
        font-size: 14px;
        color: #777;
        background-color: #F7F9FC;
        padding: 0;
        padding: 32px;
        
        border-bottom-left-radius: 8px;
        border-bottom-right-radius: 8px;
      }

      .email-footer p {
        margin: 0;
        margin-bottom: 4px;
      }

      .email-footer a {
        color: #007bff;
        text-decoration: none;
      }

      .email-footer a:hover {
        text-decoration: underline;
      }
      .logo-container{
        text-align: center;
        margin-bottom: 16px;
      }
      .footer-logo{
        margin-bottom: 16px;
      }
    </style>
  </head>
  <body>
    <div class="card">
      <div class="logo-container">
        <img src="./reconlogo.svg"/>
      </div>
      
    <div class="email-container">
      
        <!-- Header Section -->
        <div class="email-header">
          <h2>Critical Failure in Cron Job</h2>
        </div>

        <!-- Body Section -->
        <div class="email-body">
          <p>Dear Team,</p>
          <p>
            We encountered a failure during the execution of a critical task in
            the reconciliation process. Below are the details of the issue:
          </p>

          <!-- Danger Note -->
          <div class="danger-note">
            <strong>Urgent:</strong> A critical error occurred. Immediate action
            is required.
          </div>

          <p><strong>Error Details:</strong></p>
          <div class="error-details">${errorDetails}</div>

          <p>
            Please investigate the issue as soon as possible to prevent further
            disruptions.
          </p>
        </div>

        <!-- Footer Section -->
        <div class="email-footer">
          <img src="./reconfooterlogo.svg" class="footer-logo"/>
          <p>Best Regards,</p>
          <p>CAMSPay Recon Team</p>
          <p>
            If you have any questions, contact us at
            <a href="mailto:support@uitoux.in">support@uitoux.in</a>
          </p>
        </div>
      </div>
    </div>
    </div>
  </body>
</html>
  `;
};