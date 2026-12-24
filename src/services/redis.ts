const zlib = require("zlib");
import { createClient } from "redis";
import { Worker } from "bullmq";
import { Redis as BullRedis } from "ioredis";
import IORedis from "ioredis";
import transactionReport from "../controllers/utils/transactionReport";
// import { Redis as BullRedis } from 'bullmq';

// queue.ts

import Redis from "ioredis";

import { Queue } from "bullmq";

let client: any;

// Call redis connection
export async function connectRedis() {
  if (client && client.isOpen) {
    return client;
  }

  client = createClient({
    url: process.env.REDIS_URL,
    password: process.env.REDIS_PASSWORD,
    socket: {
      tls: true,
      rejectUnauthorized: false,
      connectTimeout: 30000, // Increased timeout to 30 seconds
      reconnectStrategy: (retries) => {
        if (retries > 10) {
          console.error('❌ Redis: Max reconnection attempts reached');
          return new Error('Max reconnection attempts reached');
        }
        const delay = Math.min(retries * 100, 5000);
        console.log(`🔄 Redis: Reconnecting in ${delay}ms (attempt ${retries})`);
        return delay;
      },
      // node-redis forwards these to tls.connect(); @types/node TLS typings omit them.
      // keepAlive is a boolean; the idle delay belongs on keepAliveInitialDelay.
      ...({
        keepAlive: true,
        keepAliveInitialDelay: 30000,
      } as object),
    },
    // Add ping interval to keep connection alive
    pingInterval: 30000, // Ping every 30 seconds
  });

  // Enhanced error handling
  client.on("error", (err: any) => {
    console.error("❌ Redis Client Error:", err);
    // Don't throw, let reconnection strategy handle it
  });

  client.on("connect", () => {
    console.log("✅ Redis: Connected");
  });

  client.on("ready", () => {
    console.log("✅ Redis: Ready");
  });

  client.on("reconnecting", () => {
    console.log("🔄 Redis: Reconnecting...");
  });

  client.on("end", () => {
    console.log("⚠️ Redis: Connection ended");
  });

  try {
    await client.connect();
    console.log("✅ Connected to Redis");
  } catch (err) {
    console.error("❌ Redis connection failed:", err);
    // Don't throw immediately, let reconnection strategy handle it
    // But log the error for monitoring
  }

  return client;
}

// Get Redis client with health check and auto-reconnect
export async function getRedisClient() {
  try {
    if (!client || !client.isOpen) {
      console.log("🔄 Redis: Reconnecting...");
      await connectRedis();
    }
    // Test connection with ping
    await client.ping();
    return client;
  } catch (err) {
    console.error("❌ Redis: Connection check failed, reconnecting...", err);
    client = null; // Reset client
    return await connectRedis();
  }
}

export default class AzureRedis {
  constructor() { }
  // Storage File in Redis
  async storageFileRedis(data: any, redisKey: string) {
    try {
      console.log("🔗 Connecting to Redis...");

      // connect to Azure redis server
      await connectRedis();
      // Compress the data before storing it in Redis
      await zlib.gzip(
        JSON.stringify(data),
        async (err: Error | null, compressedData: Buffer) => {
          if (err) {
            console.error("Compression error:", err);
            return;
          }
          // Data compressed successfully
          const getProduct = redisKey.split(":")[1];

          const getKey = redisKey.split(":")[2];
          await client.hSet(
            getProduct,
            getKey,
            compressedData.toString("base64")
          );

          // Set TTL of 24 hours (86400 seconds) on the whole hash key
          await client.expire(getProduct, 86400);

          // i am getting error whole reconnect the redis so i am commend off this quit function
          // await client.quit();
        }
      );
    } catch (error: any) {
      console.log(error);

      throw new Error();
    } finally {
      // await client.quit();
    }
  }
  // Get Data And Decompress from Redis
  public async getAndDecompress(key: string): Promise<any> {
    try {
      if (!key) return null;
      // Connect to Azure Redis server
      await connectRedis();

      // Retrieve data from Redis
      // const redisData = await client.get(key);
      const getProduct = key.split(":")[1];
      const getKey = key.split(":")[2];
      const redisData = await client.hGet(getProduct, getKey);

      if (!redisData) {
        console.error("No data found in Redis");
        return null;
      }

      // Decode Redis data to Buffer
      const getValue =
        typeof redisData === "string"
          ? Buffer.from(redisData, "base64") // Decode from base64 if necessary
          : Buffer.from(redisData);

      // Decompress the data using zlib and return as Promise
      const decompressedData = await new Promise<Buffer>((resolve, reject) => {
        zlib.gunzip(getValue, (err: Error, result: Buffer) => {
          if (err) {
            return reject(err);
          }
          resolve(result);
        });
      });

      // Parse the decompressed data to JSON
      const parsedData = JSON.parse(decompressedData.toString());
      // console.log("Parsed Data:", parsedData);

      return JSON.parse(parsedData);
    } catch (error) {
      console.error("Error in getAndDecompress:", error);
      throw error;
    } finally {
      // Disconnect from Redis
      // await client.quit();
    }
  }
  // Close Redis connection
  async close() {
    if (client && client.isOpen) {
      await client.quit();
    }
  }
  // Delete Key From Redis
  public async deleteKeyFromRedis(key: any) {
    try {
      // Connect to Redis
      await connectRedis();

      // Delete the key
      const result = await client.del(key);
      if (result === 1) {
        console.log(`✅ Redis key "${key}" deleted successfully`);
      } else {
        console.log(`ℹ️ Redis key "${key}" does not exist`);
      }
    } catch (error) {
      console.error("Error deleting key:", error);
    } finally {
      // Disconnect from Redis
      // await client.quit();
    }
  }
  // Flush All Redis Data
  public async flushRedis() {
    try {
      // Connect to Redis
      await connectRedis();

      // Flush all data from Redis
      const result = await client.flushAll();
      console.log("✅ Redis flushed successfully");
      return {
        success: true,
        message: "Redis flushed successfully",
      };
    } catch (error: any) {
      console.error("❌ Error flushing Redis:", error);
      throw error;
    }
  }
  // Flush Redis by Pattern (delete keys matching pattern)
  public async flushRedisByPattern(pattern: string) {
    try {
      // Connect to Redis
      await connectRedis();

      // Get all keys matching the pattern
      const keys = await client.keys(pattern);
      
      if (keys.length === 0) {
        return {
          success: true,
          message: `No keys found matching pattern: ${pattern}`,
          deletedCount: 0,
        };
      }

      // Delete all matching keys
      const deletedCount = await client.del(keys);
      console.log(`✅ Deleted ${deletedCount} keys matching pattern: ${pattern}`);
      
      return {
        success: true,
        message: `Successfully deleted ${deletedCount} keys matching pattern: ${pattern}`,
        deletedCount,
      };
    } catch (error: any) {
      console.error("❌ Error flushing Redis by pattern:", error);
      throw error;
    }
  }
  // createKeyForMerchantVolume
  public createKeyForMerchantVolume = async (
    reconId: any,
    merchantAndSub: any,
    monthYear: string
  ) => {
    try {
      const objectValue = {
        check: false,
        value: "",
      };

      await client.hSet(
        reconId,
        `${merchantAndSub}-${monthYear}`,
        JSON.stringify(objectValue)
      );
      const redisData = await client.hGetAll(reconId);
      const parsedData: Record<string, any> = {};
      for (const [field, value] of Object.entries(redisData)) {
        // Ensure value is a string before parsing
        if (typeof value === "string") {
          try {
            parsedData[field] = JSON.parse(value);
            // if(JSON.parse(value)) console.log(JSON.parse(value).check,'check ..');
          } catch (e) {
            console.warn(`⚠️ Failed to parse JSON for field ${field}:`, value);
            parsedData[field] = value;
          }
        } else {
          parsedData[field] = value;
        }
      }
    } catch (error) {
      throw error;
    }
  };
  // Get Bull Connection
  getBullConnection = async () => {
    const redisUrl = process.env.REDIS_URL!;
    const redisPassword = process.env.REDIS_PASSWORD!;

    const redis = new IORedis(redisUrl, {
      password: redisPassword,
      tls: {
        rejectUnauthorized: false,
      },
      maxRetriesPerRequest: null, // ✅ Required by BullMQ
    });

    redis.on("error", (err) => {
      console.error("IORedis error for BullMQ:", err);
    });

    return redis as BullRedis;
  };
  // Create Merchant Queue
  createMerchantQueue = async () => {
    const connection = await this.getBullConnection();

    return new Queue("merchant-volume-queue", {
      connection,
      defaultJobOptions: {
        removeOnComplete: true,
        removeOnFail: false,
      },
    });
  };
  // Add Merchant Job
  addMerchantJob = async (
    reconRecordDetailsId: string,
    merchantIdAadSubBillerId: string,
    monthYear: string,
    payload: any
  ) => {
    const queue = await this.createMerchantQueue();

    const jobId = `${reconRecordDetailsId}-${merchantIdAadSubBillerId}-${monthYear}-${Date.now()}`;

    try {
      await queue.add(jobId, payload, { jobId });
      console.log(`✅ Job queued: ${jobId}`);
    } catch (err) {
      console.error(`❌ Error adding job: ${jobId}`, err);
    }
  };
  // Volum Worker
  volumeWorker = async (
    reconRecordDetailsId: string,
    merchantId: string,
    subBillerId: string,
    monthYear: string,
    objectValue: any,
    createdStart: any,
    createdEnd: any,
    attempt: number = 1
  ): Promise<void> => {
    const maxRetries = 10;
    const lockKey = `task-lock-${merchantId}-${subBillerId}-${monthYear}`;

    try {
      const isTaskRunning = await client.get(lockKey);
      console.log(isTaskRunning, "isTaskRunning ..", lockKey);

      if (isTaskRunning) {
        if (attempt > maxRetries) {
          console.warn(
            `Max retry attempts reached for merchant ${merchantId}, subBiller ${subBillerId}, monthYear ${monthYear}`
          );
          return;
        }
        const delayTime = Math.min(5000 * Math.pow(2, attempt), 30000); // Cap at 30s
        await new Promise((resolve) => setTimeout(resolve, delayTime));
        return this.volumeWorker(
          reconRecordDetailsId,
          merchantId,
          subBillerId,
          monthYear,
          objectValue,
          attempt + 1,
          createdStart,
          createdEnd
        );

        // const delayTime = Math.min(5000 * Math.pow(2, attempt), 30000); // Cap at 30s
        // const { default: delay } = await import('delay');
        //  await delay(delayTime);
        //  return this.volumeWorker(reconRecordDetailsId, merchantId, subBillerId, monthYear, objectValue, attempt + 1);
      }

      // Lock for 1 hour
      await client.set(lockKey, "locked", { EX: 3600 });

      const job = `${reconRecordDetailsId}-${merchantId}-${subBillerId}-${monthYear}`;
      await transactionReport.calculatingVolume(
        job, objectValue,
        createdStart,
        createdEnd
      );

      console.log(
        `Task completed for merchant ${merchantId}, subBiller ${subBillerId}, monthYear ${monthYear}`
      );
      await client.del(lockKey);
    } catch (error) {
      console.error(
        `Error processing task for merchant ${merchantId}, subBiller ${subBillerId}, monthYear ${monthYear}:`,
        error
      );
      await client.del(lockKey); // Optionally clear lock on error to prevent deadlock
    }
  };

  public async getAndDecompressForVolume(key: string): Promise<any> {
    try {
      // Connect to Azure Redis server
      await connectRedis();

      // Retrieve data from Redis
      // const redisData = await client.get(key);
      const getProduct = key.split(":")[0];
      const getKey = key.split(":")[1];
      const redisData = await client.hGet(getProduct, getKey);
      // console.log(redisData,'redisData..');

      if (!redisData) {
        console.error("No data found in Redis");
        return null;
      }

      // Decode Redis data to Buffer
      const getValue =
        typeof redisData === "string"
          ? Buffer.from(redisData, "base64") // Decode from base64 if necessary
          : Buffer.from(redisData);

      // Decompress the data using zlib and return as Promise
      const decompressedData = await new Promise<Buffer>((resolve, reject) => {
        zlib.gunzip(getValue, (err: Error, result: Buffer) => {
          if (err) {
            return reject(err);
          }
          resolve(result);
        });
      });
      // console.log(redisData,'decompressedData..');
      // Parse the decompressed data to JSON
      const parsedData = JSON.parse(decompressedData.toString());
      // console.log("Parsed Data:", parsedData);
      return parsedData;
    } catch (error) {
      console.error("Error in getAndDecompress:", error);
      throw error;
    } finally {
    }
  }
  async storageFileRedisForVolume(data: any, redisKey: string) {
    try {
      // connect to Azure redis server
      await connectRedis();
      // Compress the data before storing it in Redis
      await zlib.gzip(
        JSON.stringify(data),
        async (err: Error | null, compressedData: Buffer) => {
          if (err) {
            console.error("Compression error:", err);
            return;
          }
          // Data compressed successfully
          const getProduct = redisKey.split(":")[0];

          const getKey = redisKey.split(":")[1];
          await client.hSet(
            getProduct,
            getKey,
            compressedData.toString("base64")
          );

          // Set TTL of 24 hours (86400 seconds) on the whole hash key
          await client.expire(getProduct, 86400);

          // i am getting error whole reconnect the redis so i am commend off this quit function
          // await client.quit();
        }
      );
    } catch (error: any) {
      console.log(error);

      throw new Error();
    } finally {
      // await client.quit();
    }
  }

  checkIfThereAnyTaskCreate = async (taskId: string) => {
    try {
      // connect to Azure redis server
      if (!client)
        await connectRedis();
      const lockKey = `task-updating-${taskId}`;
      const isTaskRunning = await client.get(lockKey);

      if (isTaskRunning) {
        console.log(`⚠️ Task ${taskId} is currently being processed`);

        return {
          status: false,
          message: `Task ${taskId} is currently being updated. Please wait until the process is complete.`,
        };
      }
      return {
        status: true,
        message: `No active update found for task ${taskId}.`,
      };
    } catch (error) {
      console.error(`Error checking task lock for ${taskId}:`, error);
      return {
        status: false,
        message: `An error occurred while checking the task status.`,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  };

  setRedisKeyForTaskProcess = async (taskId: string) => {
    try {
      await connectRedis();
      const lockKey = `task-updating-${taskId}`;
      const lockTtlSeconds =
        taskId === "cron" || taskId === "taskConsolidation" ? 7200 : 900;

      // Atomic lock: only one replica can acquire (SET NX). Safe with min replicas > 1.
      const acquired = await client.set(lockKey, "locked", {
        NX: true,
        EX: lockTtlSeconds,
      });

      if (!acquired) {
        console.log(`⚠️ Task ${taskId} is already being processed`);
        return {
          status: false,
          message: `Task ${taskId} is already being processed. Please wait until it completes.`,
        };
      }

      return {
        status: true,
        message: `Lock acquired for task ${taskId}.`,
      };
    } catch (error) {
      console.error(`Error setting lock for task ${taskId}:`, error);
      return {
        status: false,
        message: `Failed to acquire lock for task ${taskId}.`,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  };

  checkIfLockedOrNot = async (taskId: any) => {
    try {
      await connectRedis();
      const lockKey = `task-updating-${taskId}`;

      const isTaskRunning = await client.get(lockKey);

      if (isTaskRunning) {
        return {
          status: false,
          message: `The Cron Job is already being processed. Please wait until it completes.`,
        };
      }

      return { status: true, message: 'There have no cron job is running .' }

    } catch (error: any) {
      return {
        status: false,
        message: error.message || 'Something went wrong ',
      };
    }
  };

  /**
   * Check if any manual task update is locked in Redis (task-updating-manuel-*).
   * Used by cron to avoid running when a manual task is already in progress (prevents duplicates).
   */
  checkIfAnyManualTaskLocked = async (): Promise<{ status: boolean; message: string; lockedKeys?: string[] }> => {
    try {
      await connectRedis();
      const pattern = 'task-updating-manuel-*';
      const keys = await client.keys(pattern);

      if (keys && keys.length > 0) {
        console.log(`⚠️ Cron skipped: manual task(s) already in progress: ${keys.join(', ')}`);
        return {
          status: false,
          message: 'A manual task update is already in progress. Cron skipped to avoid duplicate processing.',
          lockedKeys: keys,
        };
      }
      return {
        status: true,
        message: 'No manual task lock found.',
      };
    } catch (error: any) {
      console.error('Error checking manual task locks:', error);
      return {
        status: false,
        message: error?.message || 'Failed to check manual task locks.',
      };
    }
  };
}
