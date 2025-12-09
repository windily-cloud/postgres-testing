import { db } from "../db";
import { usersSnowflake, usersUuidV4, usersUuidV7 } from "../db/schema";
import {
    generateBatchSnowflakeData,
    generateBatchUuidV4Data,
    generateBatchUuidV7Data,
} from "../utils/fakerData";

interface InsertResult {
    tableName: string;
    totalRecords: number;
    batchSize: number;
    duration: number;
    recordsPerSecond: number;
}

// 批量插入测试
export async function benchmarkInsert(
    tableName: "uuid_v4" | "uuid_v7" | "snowflake",
    totalRecords: number,
    batchSize: number = 100,
): Promise<InsertResult> {
    const startTime = Date.now();
    let inserted = 0;

    // 限制最大批次大小，避免参数过多（2核4G服务器优化）
    const MAX_BATCH_SIZE = 200;
    const safeBatchSize = Math.min(batchSize, MAX_BATCH_SIZE);

    const getTable = () => {
        switch (tableName) {
            case "uuid_v4":
                return usersUuidV4;
            case "uuid_v7":
                return usersUuidV7;
            case "snowflake":
                return usersSnowflake;
        }
    };

    const getBatchData = (count: number) => {
        switch (tableName) {
            case "uuid_v4":
                return generateBatchUuidV4Data(count);
            case "uuid_v7":
                return generateBatchUuidV7Data(count);
            case "snowflake":
                return generateBatchSnowflakeData(count);
        }
    };

    const table = getTable();

    // 清空表
    await db.delete(table);

    // 批量插入，使用安全的批次大小
    while (inserted < totalRecords) {
        const remaining = totalRecords - inserted;
        const currentBatchSize = Math.min(safeBatchSize, remaining);

        try {
            const batchData = getBatchData(currentBatchSize);
            await db.insert(table).values(batchData);
            inserted += currentBatchSize;

            // 显示进度
            const progressInterval = Math.max(1000, safeBatchSize * 10);
            if (inserted % progressInterval === 0 || inserted === totalRecords) {
                console.log(
                    `  ${tableName}: 已插入 ${inserted}/${totalRecords} 条记录`,
                );
            }
        } catch (error: any) {
            // 如果批次太大导致错误，尝试更小的批次
            if (currentBatchSize > 10 && error?.code === "08P01") {
                console.log(
                    `  警告: 批次大小 ${currentBatchSize} 过大，尝试更小的批次...`,
                );
                const smallerBatchSize = Math.floor(currentBatchSize / 2);
                const smallerBatchData = getBatchData(
                    Math.min(smallerBatchSize, remaining),
                );
                await db.insert(table).values(smallerBatchData);
                inserted += Math.min(smallerBatchSize, remaining);
            } else {
                throw error;
            }
        }
    }

    const endTime = Date.now();
    const duration = (endTime - startTime) / 1000; // 秒
    const recordsPerSecond = totalRecords / duration;

    return {
        tableName,
        totalRecords,
        batchSize: safeBatchSize,
        duration,
        recordsPerSecond,
    };
}

// 测试不同批次大小的插入性能
// 针对2核4G服务器，使用较小的批次大小
export async function benchmarkInsertWithDifferentBatchSizes(
    tableName: "uuid_v4" | "uuid_v7" | "snowflake",
    totalRecords: number,
    batchSizes: number[] = [50, 100, 200, 500],
): Promise<InsertResult[]> {
    const results: InsertResult[] = [];

    for (const batchSize of batchSizes) {
        try {
            console.log(`\n测试 ${tableName} 表，批次大小: ${batchSize}`);
            const result = await benchmarkInsert(tableName, totalRecords, batchSize);
            results.push(result);
            console.log(`  完成: ${result.recordsPerSecond.toFixed(2)} 条/秒`);
        } catch (error: any) {
            console.error(`  错误: 批次大小 ${batchSize} 测试失败:`, error.message);
            // 继续测试下一个批次大小
        }
    }

    return results;
}
