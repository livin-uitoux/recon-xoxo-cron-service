import os from 'os';
// import  camspay  from '../controllers/transactionRefetch/camspay'; // adjust path
import camspay from '../controllers/cron/inProgressCron/inProgressToCaptured';
let emailSent = false;

export function monitorHeap(limitInMB: number, alertThresholdMB: number = 800) {
  const checkInterval = 1000;

  setInterval( async () => {
    const heapUsedMB = process.memoryUsage().heapUsed / 1024 / 1024;

    if (heapUsedMB > alertThresholdMB && !emailSent) {
      emailSent = true;
      console.error(`🧨 High memory usage detected: ${heapUsedMB.toFixed(2)} MB`);

      try {
        console.log('📧 Sending heap alert email...');
        await camspay.sendSuccessEmailWithCSV(
          [{ error: 'Heap memory exceeded', stack: `Used: ${heapUsedMB.toFixed(2)} MB` }],
          {
            email: 'arunachalamuthumariappan@uitoux.in',
            subject: '[XOXO] ⚠️ Memory Limit Breach',
            text: `Heap usage exceeded threshold in Azure container: ${os.hostname()}`,
          }
        );
        console.log('✅ Email sent successfully');
      } catch (e) {
        console.error('❌ Email sending failed:', e);
      }

      // Delay before exit to flush I/O
      setTimeout(() => {
        console.log('💥 Exiting after email sent...');
        process.exit(1);
      }, 5000); // wait 5 seconds
    }

    if (heapUsedMB > limitInMB) {
      if (!emailSent) console.warn('⚠️ High memory but no email sent yet.');
      console.log(`💥 Exiting due to hard heap limit`);
      setTimeout(() => process.exit(1), 3000); // fallback exit
    }

  }, checkInterval);
}
