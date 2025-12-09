import * as dotenv from "dotenv";
import { eq, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import { usersSnowflake, usersUuidV4, usersUuidV7 } from "../db/schema";
import {
    generateBatchSnowflakeData,
    generateBatchUuidV4Data,
    generateBatchUuidV7Data,
} from "../utils/fakerData";
import { getIndexStats } from "./indexBenchmark";

dotenv.config({ path: ".env" });

type TableType = "uuid_v4" | "uuid_v7" | "snowflake";

interface PerformanceReport {
    tableName: string;
    totalRecords: number;
    queryPerformance: {
        singleQuery: {
            avgDuration: number;
            p50: number;
            p95: number;
            p99: number;
        };
        smallBatchQuery: {
            avgDuration: number;
            p50: number;
            p95: number;
            p99: number;
        };
    };
    updatePerformance: {
        singleUpdate: {
            avgDuration: number;
            p50: number;
            p95: number;
            p99: number;
        };
        smallBatchUpdate: {
            avgDuration: number;
            p50: number;
            p95: number;
            p99: number;
        };
    };
    insertPerformance: {
        singleInsert: {
            avgDuration: number;
            p50: number;
            p95: number;
            p99: number;
        };
        smallBatchInsert: {
            avgDuration: number;
            p50: number;
            p95: number;
            p99: number;
        };
    };
    storageStats: {
        tableSize: string;
        indexSize: string;
        totalSize: string;
        rowCount: number;
        bytesPerRow: number;
    };
    timestamp: string;
}

// 计算百分位数
function calculatePercentile(times: number[], percentile: number): number {
    const sorted = [...times].sort((a, b) => a - b);
    const index = Math.ceil((sorted.length * percentile) / 100) - 1;
    return sorted[Math.max(0, index)];
}

// 获取表对象
function getTable(tableName: TableType) {
    switch (tableName) {
        case "uuid_v4":
            return usersUuidV4;
        case "uuid_v7":
            return usersUuidV7;
        case "snowflake":
            return usersSnowflake;
    }
}

// 获取批量数据生成函数
function getBatchDataGenerator(tableName: TableType) {
    switch (tableName) {
        case "uuid_v4":
            return generateBatchUuidV4Data;
        case "uuid_v7":
            return generateBatchUuidV7Data;
        case "snowflake":
            return generateBatchSnowflakeData;
    }
}

// 解析PostgreSQL大小字符串为字节数
function parseSizeToBytes(sizeStr: string): number {
    const units: Record<string, number> = {
        bytes: 1,
        kB: 1024,
        MB: 1024 * 1024,
        GB: 1024 * 1024 * 1024,
        TB: 1024 * 1024 * 1024 * 1024,
    };

    const match = sizeStr.match(/^([\d.]+)\s*(\w+)$/);
    if (!match) return 0;

    const value = parseFloat(match[1]);
    const unit = match[2].toLowerCase();
    return value * (units[unit] || 1);
}

// 计算每行字节数
function calculateBytesPerRow(
    totalSizeBytes: number,
    rowCount: number,
): number {
    if (rowCount === 0) return 0;
    return totalSizeBytes / rowCount;
}

// 1. 查询性能测试 - 单条查询
async function benchmarkSingleQuery(
    tableName: TableType,
    sampleSize: number = 1000,
): Promise<{
    avgDuration: number;
    p50: number;
    p95: number;
    p99: number;
}> {
    const table = getTable(tableName);

    // 获取随机ID样本
    const sampleIds = await db
        .select({ id: table.id })
        .from(table)
        .limit(sampleSize);

    if (sampleIds.length === 0) {
        throw new Error(`表 ${tableName} 中没有数据`);
    }

    const queryTimes: number[] = [];

    // 执行单条查询
    for (const { id } of sampleIds) {
        const startTime = process.hrtime.bigint();
        await db.select().from(table).where(eq(table.id, id)).limit(1);
        const endTime = process.hrtime.bigint();
        const duration = Number(endTime - startTime) / 1_000_000; // 转换为毫秒
        queryTimes.push(duration);
    }

    const avgDuration = queryTimes.reduce((a, b) => a + b, 0) / queryTimes.length;
    const p50 = calculatePercentile(queryTimes, 50);
    const p95 = calculatePercentile(queryTimes, 95);
    const p99 = calculatePercentile(queryTimes, 99);

    return { avgDuration, p50, p95, p99 };
}

// 2. 查询性能测试 - 小批量查询（每次不超过10条）
async function benchmarkSmallBatchQuery(
    tableName: TableType,
    batchSize: number = 10,
    totalSamples: number = 1000,
): Promise<{
    avgDuration: number;
    p50: number;
    p95: number;
    p99: number;
}> {
    const table = getTable(tableName);

    // 确保批次大小不超过10
    const safeBatchSize = Math.min(batchSize, 10);

    // 获取随机ID样本
    const sampleIds = await db
        .select({ id: table.id })
        .from(table)
        .limit(totalSamples);

    if (sampleIds.length === 0) {
        throw new Error(`表 ${tableName} 中没有数据`);
    }

    const queryTimes: number[] = [];
    const idArray = sampleIds.map((item) => item.id);

    // 将样本ID分成多个批次（每批不超过10条）
    const batches: Array<typeof idArray> = [];
    for (let i = 0; i < idArray.length; i += safeBatchSize) {
        batches.push(idArray.slice(i, i + safeBatchSize));
    }

    // 执行批量查询
    for (const batch of batches) {
        const startTime = process.hrtime.bigint();
        await db.select().from(table).where(inArray(table.id, batch));
        const endTime = process.hrtime.bigint();
        const duration = Number(endTime - startTime) / 1_000_000; // 转换为毫秒
        queryTimes.push(duration);
    }

    if (queryTimes.length === 0) {
        throw new Error("没有执行任何查询");
    }

    const avgDuration = queryTimes.reduce((a, b) => a + b, 0) / queryTimes.length;
    const p50 = calculatePercentile(queryTimes, 50);
    const p95 = calculatePercentile(queryTimes, 95);
    const p99 = calculatePercentile(queryTimes, 99);

    return { avgDuration, p50, p95, p99 };
}

// 3. 更新性能测试 - 单条更新
async function benchmarkSingleUpdate(
    tableName: TableType,
    sampleSize: number = 1000,
): Promise<{
    avgDuration: number;
    p50: number;
    p95: number;
    p99: number;
}> {
    const table = getTable(tableName);
    const generateData = getBatchDataGenerator(tableName);

    // 获取随机ID样本
    const sampleIds = await db
        .select({ id: table.id })
        .from(table)
        .limit(sampleSize);

    if (sampleIds.length === 0) {
        throw new Error(`表 ${tableName} 中没有数据`);
    }

    const updateTimes: number[] = [];

    // 执行单条更新
    for (const { id } of sampleIds) {
        const newData = generateData(1)[0];
        const startTime = process.hrtime.bigint();
        await db
            .update(table)
            .set({
                name: newData.name,
                email: newData.email,
                address: newData.address,
                phone: newData.phone,
                description: newData.description,
                updatedAt: new Date(),
            })
            .where(eq(table.id, id));
        const endTime = process.hrtime.bigint();
        const duration = Number(endTime - startTime) / 1_000_000; // 转换为毫秒
        updateTimes.push(duration);
    }

    const avgDuration =
        updateTimes.reduce((a, b) => a + b, 0) / updateTimes.length;
    const p50 = calculatePercentile(updateTimes, 50);
    const p95 = calculatePercentile(updateTimes, 95);
    const p99 = calculatePercentile(updateTimes, 99);

    return { avgDuration, p50, p95, p99 };
}

// 4. 更新性能测试 - 小批量更新（每次不超过10条）
async function benchmarkSmallBatchUpdate(
    tableName: TableType,
    batchSize: number = 10,
    totalSamples: number = 1000,
): Promise<{
    avgDuration: number;
    p50: number;
    p95: number;
    p99: number;
}> {
    const table = getTable(tableName);
    const generateData = getBatchDataGenerator(tableName);

    // 确保批次大小不超过10
    const safeBatchSize = Math.min(batchSize, 10);

    // 获取随机ID样本
    const sampleIds = await db
        .select({ id: table.id })
        .from(table)
        .limit(totalSamples);

    if (sampleIds.length === 0) {
        throw new Error(`表 ${tableName} 中没有数据`);
    }

    const updateTimes: number[] = [];
    const idArray = sampleIds.map((item) => item.id);

    // 将样本ID分成多个批次（每批不超过10条）
    const batches: Array<typeof idArray> = [];
    for (let i = 0; i < idArray.length; i += safeBatchSize) {
        batches.push(idArray.slice(i, i + safeBatchSize));
    }

    // 执行批量更新
    for (const batch of batches) {
        const newData = generateData(batch.length);
        const startTime = process.hrtime.bigint();

        // 对于批量更新，我们需要逐个更新（因为Drizzle ORM不支持批量更新不同值）
        for (let i = 0; i < batch.length; i++) {
            await db
                .update(table)
                .set({
                    name: newData[i].name,
                    email: newData[i].email,
                    address: newData[i].address,
                    phone: newData[i].phone,
                    description: newData[i].description,
                    updatedAt: new Date(),
                })
                .where(eq(table.id, batch[i]));
        }

        const endTime = process.hrtime.bigint();
        const duration = Number(endTime - startTime) / 1_000_000; // 转换为毫秒
        updateTimes.push(duration);
    }

    if (updateTimes.length === 0) {
        throw new Error("没有执行任何更新");
    }

    const avgDuration =
        updateTimes.reduce((a, b) => a + b, 0) / updateTimes.length;
    const p50 = calculatePercentile(updateTimes, 50);
    const p95 = calculatePercentile(updateTimes, 95);
    const p99 = calculatePercentile(updateTimes, 99);

    return { avgDuration, p50, p95, p99 };
}

// 5. 插入性能测试 - 单条插入
async function benchmarkSingleInsert(
    tableName: TableType,
    sampleSize: number = 1000,
): Promise<{
    avgDuration: number;
    p50: number;
    p95: number;
    p99: number;
}> {
    const table = getTable(tableName);
    const generateData = getBatchDataGenerator(tableName);

    const insertTimes: number[] = [];

    // 执行单条插入
    for (let i = 0; i < sampleSize; i++) {
        const data = generateData(1)[0];
        const startTime = process.hrtime.bigint();
        await db.insert(table).values(data);
        const endTime = process.hrtime.bigint();
        const duration = Number(endTime - startTime) / 1_000_000; // 转换为毫秒
        insertTimes.push(duration);
    }

    const avgDuration =
        insertTimes.reduce((a, b) => a + b, 0) / insertTimes.length;
    const p50 = calculatePercentile(insertTimes, 50);
    const p95 = calculatePercentile(insertTimes, 95);
    const p99 = calculatePercentile(insertTimes, 99);

    return { avgDuration, p50, p95, p99 };
}

// 6. 插入性能测试 - 小批量插入（每次不超过10条）
async function benchmarkSmallBatchInsert(
    tableName: TableType,
    batchSize: number = 10,
    totalSamples: number = 1000,
): Promise<{
    avgDuration: number;
    p50: number;
    p95: number;
    p99: number;
}> {
    const table = getTable(tableName);
    const generateData = getBatchDataGenerator(tableName);

    // 确保批次大小不超过10
    const safeBatchSize = Math.min(batchSize, 10);

    const insertTimes: number[] = [];

    // 执行批量插入
    let inserted = 0;
    while (inserted < totalSamples) {
        const remaining = totalSamples - inserted;
        const currentBatchSize = Math.min(safeBatchSize, remaining);

        const batchData = generateData(currentBatchSize);
        const startTime = process.hrtime.bigint();
        await db.insert(table).values(batchData);
        const endTime = process.hrtime.bigint();
        const duration = Number(endTime - startTime) / 1_000_000; // 转换为毫秒
        insertTimes.push(duration);

        inserted += currentBatchSize;
    }

    if (insertTimes.length === 0) {
        throw new Error("没有执行任何插入");
    }

    const avgDuration =
        insertTimes.reduce((a, b) => a + b, 0) / insertTimes.length;
    const p50 = calculatePercentile(insertTimes, 50);
    const p95 = calculatePercentile(insertTimes, 95);
    const p99 = calculatePercentile(insertTimes, 99);

    return { avgDuration, p50, p95, p99 };
}

// 运行单个表的性能测试
async function runBenchmarkForTable(
    tableName: TableType,
    totalRecords: number,
): Promise<PerformanceReport> {
    console.log("\n" + "=".repeat(60));
    console.log(
        `开始测试表: ${tableName} (总记录数: ${totalRecords.toLocaleString()})`,
    );
    console.log("=".repeat(60));

    // 检查表是否有足够的数据
    const table = getTable(tableName);
    const countResult = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(table);
    const currentCount = countResult[0]?.count || 0;

    if (currentCount < totalRecords) {
        console.log(
            `\n警告: 表 ${tableName} 当前只有 ${currentCount.toLocaleString()} 条记录，` +
            `少于要求的 ${totalRecords.toLocaleString()} 条记录。`,
        );
        console.log("将使用现有数据进行测试。");
    }

    const testSampleSize = Math.min(1000, Math.floor(currentCount / 100));

    // 1. 查询性能测试
    console.log("\n1. 查询性能测试");
    console.log("-".repeat(60));

    console.log("  1.1 单条查询测试...");
    const singleQueryResult = await benchmarkSingleQuery(
        tableName,
        testSampleSize,
    );
    console.log(
        `    平均响应时间: ${singleQueryResult.avgDuration.toFixed(2)} ms`,
    );
    console.log(`    P50: ${singleQueryResult.p50.toFixed(2)} ms`);
    console.log(`    P95: ${singleQueryResult.p95.toFixed(2)} ms`);
    console.log(`    P99: ${singleQueryResult.p99.toFixed(2)} ms`);

    console.log("  1.2 小批量查询测试（每次10条）...");
    const smallBatchQueryResult = await benchmarkSmallBatchQuery(
        tableName,
        10,
        testSampleSize,
    );
    console.log(
        `    平均响应时间: ${smallBatchQueryResult.avgDuration.toFixed(2)} ms`,
    );
    console.log(`    P50: ${smallBatchQueryResult.p50.toFixed(2)} ms`);
    console.log(`    P95: ${smallBatchQueryResult.p95.toFixed(2)} ms`);
    console.log(`    P99: ${smallBatchQueryResult.p99.toFixed(2)} ms`);

    // 2. 更新性能测试
    console.log("\n2. 更新性能测试");
    console.log("-".repeat(60));

    console.log("  2.1 单条更新测试...");
    const singleUpdateResult = await benchmarkSingleUpdate(
        tableName,
        testSampleSize,
    );
    console.log(
        `    平均响应时间: ${singleUpdateResult.avgDuration.toFixed(2)} ms`,
    );
    console.log(`    P50: ${singleUpdateResult.p50.toFixed(2)} ms`);
    console.log(`    P95: ${singleUpdateResult.p95.toFixed(2)} ms`);
    console.log(`    P99: ${singleUpdateResult.p99.toFixed(2)} ms`);

    console.log("  2.2 小批量更新测试（每次10条）...");
    const smallBatchUpdateResult = await benchmarkSmallBatchUpdate(
        tableName,
        10,
        testSampleSize,
    );
    console.log(
        `    平均响应时间: ${smallBatchUpdateResult.avgDuration.toFixed(2)} ms`,
    );
    console.log(`    P50: ${smallBatchUpdateResult.p50.toFixed(2)} ms`);
    console.log(`    P95: ${smallBatchUpdateResult.p95.toFixed(2)} ms`);
    console.log(`    P99: ${smallBatchUpdateResult.p99.toFixed(2)} ms`);

    // 3. 插入性能测试
    console.log("\n3. 插入性能测试");
    console.log("-".repeat(60));

    console.log("  3.1 单条插入测试...");
    const singleInsertResult = await benchmarkSingleInsert(
        tableName,
        Math.min(100, testSampleSize),
    );
    console.log(
        `    平均响应时间: ${singleInsertResult.avgDuration.toFixed(2)} ms`,
    );
    console.log(`    P50: ${singleInsertResult.p50.toFixed(2)} ms`);
    console.log(`    P95: ${singleInsertResult.p95.toFixed(2)} ms`);
    console.log(`    P99: ${singleInsertResult.p99.toFixed(2)} ms`);

    console.log("  3.2 小批量插入测试（每次10条）...");
    const smallBatchInsertResult = await benchmarkSmallBatchInsert(
        tableName,
        10,
        Math.min(100, testSampleSize),
    );
    console.log(
        `    平均响应时间: ${smallBatchInsertResult.avgDuration.toFixed(2)} ms`,
    );
    console.log(`    P50: ${smallBatchInsertResult.p50.toFixed(2)} ms`);
    console.log(`    P95: ${smallBatchInsertResult.p95.toFixed(2)} ms`);
    console.log(`    P99: ${smallBatchInsertResult.p99.toFixed(2)} ms`);

    // 4. 存储统计
    console.log("\n4. 存储统计");
    console.log("-".repeat(60));
    const storageStats = await getIndexStats(tableName);
    const totalSizeBytes = parseSizeToBytes(storageStats.totalSize);
    const bytesPerRow = calculateBytesPerRow(
        totalSizeBytes,
        storageStats.rowCount,
    );

    console.log(`表大小: ${storageStats.tableSize}`);
    console.log(`索引大小: ${storageStats.indexSize}`);
    console.log(`总大小: ${storageStats.totalSize}`);
    console.log(`行数: ${storageStats.rowCount.toLocaleString()}`);
    console.log(`平均每行: ${bytesPerRow.toFixed(2)} 字节`);

    // 构建报告
    const report: PerformanceReport = {
        tableName,
        totalRecords: currentCount,
        queryPerformance: {
            singleQuery: singleQueryResult,
            smallBatchQuery: smallBatchQueryResult,
        },
        updatePerformance: {
            singleUpdate: singleUpdateResult,
            smallBatchUpdate: smallBatchUpdateResult,
        },
        insertPerformance: {
            singleInsert: singleInsertResult,
            smallBatchInsert: smallBatchInsertResult,
        },
        storageStats: {
            ...storageStats,
            bytesPerRow,
        },
        timestamp: new Date().toISOString(),
    };

    return report;
}

// 生成性能对比报告
function generateComparisonReport(reports: PerformanceReport[]) {
    console.log("\n\n" + "=".repeat(60));
    console.log("性能对比报告");
    console.log("=".repeat(60));

    // 查询性能对比
    console.log("\n查询性能对比 (平均响应时间 ms):");
    console.log("-".repeat(60));
    console.log(
        "表名".padEnd(15) +
        "单条查询".padEnd(15) +
        "批量查询(10条)".padEnd(18) +
        "单条P99".padEnd(15) +
        "批量P99",
    );
    console.log("-".repeat(60));
    for (const report of reports) {
        console.log(
            `${report.tableName.padEnd(15)}` +
            `${report.queryPerformance.singleQuery.avgDuration.toFixed(2).padEnd(15)}` +
            `${report.queryPerformance.smallBatchQuery.avgDuration.toFixed(2).padEnd(18)}` +
            `${report.queryPerformance.singleQuery.p99.toFixed(2).padEnd(15)}` +
            `${report.queryPerformance.smallBatchQuery.p99.toFixed(2)}`,
        );
    }

    // 更新性能对比
    console.log("\n更新性能对比 (平均响应时间 ms):");
    console.log("-".repeat(60));
    console.log(
        "表名".padEnd(15) +
        "单条更新".padEnd(15) +
        "批量更新(10条)".padEnd(18) +
        "单条P99".padEnd(15) +
        "批量P99",
    );
    console.log("-".repeat(60));
    for (const report of reports) {
        console.log(
            `${report.tableName.padEnd(15)}` +
            `${report.updatePerformance.singleUpdate.avgDuration.toFixed(2).padEnd(15)}` +
            `${report.updatePerformance.smallBatchUpdate.avgDuration.toFixed(2).padEnd(18)}` +
            `${report.updatePerformance.singleUpdate.p99.toFixed(2).padEnd(15)}` +
            `${report.updatePerformance.smallBatchUpdate.p99.toFixed(2)}`,
        );
    }

    // 插入性能对比
    console.log("\n插入性能对比 (平均响应时间 ms):");
    console.log("-".repeat(60));
    console.log(
        "表名".padEnd(15) +
        "单条插入".padEnd(15) +
        "批量插入(10条)".padEnd(18) +
        "单条P99".padEnd(15) +
        "批量P99",
    );
    console.log("-".repeat(60));
    for (const report of reports) {
        console.log(
            `${report.tableName.padEnd(15)}` +
            `${report.insertPerformance.singleInsert.avgDuration.toFixed(2).padEnd(15)}` +
            `${report.insertPerformance.smallBatchInsert.avgDuration.toFixed(2).padEnd(18)}` +
            `${report.insertPerformance.singleInsert.p99.toFixed(2).padEnd(15)}` +
            `${report.insertPerformance.smallBatchInsert.p99.toFixed(2)}`,
        );
    }

    // 存储性能对比
    console.log("\n存储性能对比:");
    console.log("-".repeat(60));
    console.log(
        "表名".padEnd(15) +
        "表大小".padEnd(15) +
        "索引大小".padEnd(15) +
        "总大小".padEnd(15) +
        "每行字节数",
    );
    console.log("-".repeat(60));
    for (const report of reports) {
        console.log(
            `${report.tableName.padEnd(15)}` +
            `${report.storageStats.tableSize.padEnd(15)}` +
            `${report.storageStats.indexSize.padEnd(15)}` +
            `${report.storageStats.totalSize.padEnd(15)}` +
            `${report.storageStats.bytesPerRow.toFixed(2)}`,
        );
    }
}

// 主测试函数
export async function runSmallScaleBenchmark(
    totalRecords: number = 10_000_000,
) {
    console.log("========================================");
    console.log("小规模性能测试");
    console.log("========================================");
    console.log(`测试数据量: ${totalRecords.toLocaleString()} 条记录`);
    console.log("测试内容: 查询性能、更新性能、插入性能、存储性能");
    console.log("每次操作不超过10条记录");
    console.log("========================================\n");

    const tables: TableType[] = ["uuid_v4", "uuid_v7", "snowflake"];
    const reports: PerformanceReport[] = [];

    try {
        for (const table of tables) {
            const report = await runBenchmarkForTable(table, totalRecords);
            reports.push(report);

            // 在测试之间添加分隔
            console.log("\n" + "=".repeat(60));
            console.log(`完成测试: ${table}`);
            console.log("=".repeat(60));
        }

        // 生成对比报告
        generateComparisonReport(reports);

        console.log("\n" + "=".repeat(60));
        console.log("所有测试完成");
        console.log("=".repeat(60));

        return reports;
    } catch (error) {
        console.error("测试过程中发生错误:", error);
        throw error;
    }
}

// 如果直接运行此文件
if (require.main === module) {
    const totalRecords = parseInt(process.env.TOTAL_RECORDS || "10000000", 10);
    runSmallScaleBenchmark(totalRecords)
        .then(() => {
            process.exit(0);
        })
        .catch((error) => {
            console.error("测试失败:", error);
            process.exit(1);
        });
}
