// Load environment variables from .env file
require('dotenv').config()

// Import the AppService class
import AppService from './server';

// Initialize the AppService
const service = new AppService();

// Start the service based on environment configuration
if (require.main && (process.env.NODE_ENV === 'prod' || process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test' || process.env.NODE_ENV === 'uat')) {
    service.start();
} else {
    console.error('Server not started.');
}


// Export port and app for other modules
export const port = process.env.PORT;
export const app = service.app;


// const date = new Date("2025-02-02 17:00:00");
// console.log(date.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }));

const date = new Date("2025-02-02 17:00:00"); 

// Convert to IST timezone
const options :any = {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23" // Ensures 24-hour format
};

// Format in IST
const formatter = new Intl.DateTimeFormat("en-GB", options);
const parts = formatter.formatToParts(date);

// Extract formatted values
const formattedDate = `${parts[4].value}-${parts[2].value}-${parts[0].value} ${parts[6].value}:${parts[8].value}:${parts[10].value}+05:30`;

