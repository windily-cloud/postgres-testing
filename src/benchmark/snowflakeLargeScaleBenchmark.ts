import * as dotenv from "dotenv";
import { sql } from "drizzle-orm";
import { db } from "../db";
import { usersSnowflake } from "../db/schema";
import { generateBatchSnowflakeData } from "../utils/fakerData";
import { getIndexDetails, getIndexStats } from "./indexBenchmark";

import {
    benchmarkBatchQuery,
    benchmarkFullTableScan,
    benchmarkQueryById,
    benchmarkRangeQuery,
} from "./queryBenchmark";

dotenv.config({ path: ".env" });

interface PerformanceReport {
    dataSize: number;
    insertPerformance: {
        duration: number;
        recordsPerSecond: number;
        batchSize: number;
    };
    storageStats: {
        tableSize: string;
        indexSize: string;
        totalSize: string;
        rowCount: number;
        bytesPerRow: number;
    };
    queryPerformance: {
        queryById: {
            avgDuration: number;
            p50: number;
            p95: number;
            p99: number;
        };
        batchQuery: Array<{
            batchSize: number;
            avgDuration: number;
            p50: number;
            p95: number;
            p99: number;
        }>;
        rangeQuery: {
            duration: number;
            recordCount: number;
        };
        fullTableScan: {
            duration: number;
            recordCount: number;
        };
    };
    timestamp: string;
}

// 针对大规模数据优化的插入函数
async function insertLargeScaleData(
    totalRecords: number,
    batchSize: number = 500,
): Promise<{ duration: number; recordsPerSecond: number }> {
    const startTime = Date.now();
    let inserted = 0;

    // 对于大规模数据，使用较大的批次大小，但不超过1000
    const MAX_BATCH_SIZE = 1000;
    const safeBatchSize = Math.min(batchSize, MAX_BATCH_SIZE);

    // 清空表
    console.log("  清空现有数据...");
    await db.delete(usersSnowflake);

    console.log(`  开始插入 ${totalRecords.toLocaleString()} 条记录...`);
    const progressInterval = Math.max(10000, Math.floor(totalRecords / 100)); // 每1%显示一次进度

    // 批量插入
    while (inserted < totalRecords) {
        const remaining = totalRecords - inserted;
        const currentBatchSize = Math.min(safeBatchSize, remaining);

        try {
            const batchData = generateBatchSnowflakeData(currentBatchSize);
            await db.insert(usersSnowflake).values(batchData);
            inserted += currentBatchSize;

            // 显示进度
            if (inserted % progressInterval === 0 || inserted === totalRecords) {
                const progress = ((inserted / totalRecords) * 100).toFixed(2);
                const elapsed = (Date.now() - startTime) / 1000;
                const rate = inserted / elapsed;
                const remaining = totalRecords - inserted;
                const eta = remaining / rate;
                console.log(
                    `  进度: ${progress}% (${inserted.toLocaleString()}/${totalRecords.toLocaleString()}) | ` +
                    `速度: ${rate.toFixed(0)} 条/秒 | ` +
                    `预计剩余: ${Math.floor(eta / 60)} 分钟`,
                );
            }
        } catch (error: any) {
            // 如果批次太大导致错误，尝试更小的批次
            if (currentBatchSize > 10 && error?.code === "08P01") {
                console.log(
                    `  警告: 批次大小 ${currentBatchSize} 过大，尝试更小的批次...`,
                );
                const smallerBatchSize = Math.floor(currentBatchSize / 2);
                const smallerBatchData = generateBatchSnowflakeData(
                    Math.min(smallerBatchSize, remaining),
                );
                await db.insert(usersSnowflake).values(smallerBatchData);
                inserted += Math.min(smallerBatchSize, remaining);
            } else {
                throw error;
            }
        }
    }

    const endTime = Date.now();
    const duration = (endTime - startTime) / 1000; // 秒
    const recordsPerSecond = totalRecords / duration;

    return { duration, recordsPerSecond };
}

// 计算每行字节数
function calculateBytesPerRow(
    totalSizeBytes: number,
    rowCount: number,
): number {
    if (rowCount === 0) return 0;
    return totalSizeBytes / rowCount;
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

// 运行单个数据规模的性能测试
async function runBenchmarkForDataSize(
    dataSize: number,
): Promise<PerformanceReport> {
    console.log("\n" + "=".repeat(60));
    console.log(`开始测试: ${dataSize.toLocaleString()} 行记录`);
    console.log("=".repeat(60));

    // 1. 插入性能测试
    console.log("\n1. 插入性能测试");
    console.log("-".repeat(60));
    const insertResult = await insertLargeScaleData(dataSize, 500);
    console.log(`\n插入完成:`);
    console.log(`  总耗时: ${insertResult.duration.toFixed(2)} 秒`);
    console.log(`  插入速度: ${insertResult.recordsPerSecond.toFixed(2)} 条/秒`);

    // 2. 存储统计
    console.log("\n2. 存储统计");
    console.log("-".repeat(60));
    const storageStats = await getIndexStats("snowflake");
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

    // 获取索引详情
    try {
        const indexDetails = await getIndexDetails("snowflake");
        if (indexDetails.length > 0) {
            console.log("\n索引详情:");
            for (const detail of indexDetails) {
                console.log(`  - ${detail.indexname}: ${detail.index_size || "N/A"}`);
            }
        }
    } catch (error) {
        console.log("  无法获取索引详情");
    }

    // 3. 查询性能测试
    console.log("\n3. 查询性能测试");
    console.log("-".repeat(60));

    // 3.1 ID查询测试
    console.log("\n3.1 ID查询测试");
    const querySampleSize = Math.min(10000, Math.floor(dataSize / 1000));
    console.log(`  测试样本数: ${querySampleSize.toLocaleString()}`);
    const queryByIdResult = await benchmarkQueryById(
        "snowflake",
        querySampleSize,
    );
    console.log(`  平均响应时间: ${queryByIdResult.duration.toFixed(2)} ms`);
    console.log(`  P50: ${queryByIdResult.percentiles.p50.toFixed(2)} ms`);
    console.log(`  P95: ${queryByIdResult.percentiles.p95.toFixed(2)} ms`);
    console.log(`  P99: ${queryByIdResult.percentiles.p99.toFixed(2)} ms`);

    // 3.2 批量查询测试
    console.log("\n3.2 批量查询测试");
    const batchSizes = [10, 50, 100, 200, 500];
    const batchQueryResults = await benchmarkBatchQuery(
        "snowflake",
        batchSizes,
        querySampleSize,
    );
    for (const result of batchQueryResults) {
        console.log(
            `  批次大小 ${result.batchSize}: 平均 ${result.duration.toFixed(2)} ms ` +
            `(P50: ${result.percentiles.p50.toFixed(2)} ms, ` +
            `P95: ${result.percentiles.p95.toFixed(2)} ms, ` +
            `P99: ${result.percentiles.p99.toFixed(2)} ms)`,
        );
    }

    // 3.3 范围查询测试
    console.log("\n3.3 范围查询测试");
    let rangeQueryResult: { duration: number; recordCount: number } | null = null;
    try {
        const rangeSize = Math.min(100000, Math.floor(dataSize / 100));
        console.log(`  查询范围大小: ${rangeSize.toLocaleString()}`);
        const result = await benchmarkRangeQuery("snowflake", rangeSize);
        rangeQueryResult = {
            duration: result.duration,
            recordCount: result.recordCount ?? 0,
        };
        console.log(`  响应时间: ${rangeQueryResult.duration.toFixed(2)} ms`);
        console.log(
            `  返回记录数: ${rangeQueryResult.recordCount.toLocaleString()}`,
        );
    } catch (error: any) {
        console.log(`  范围查询测试失败: ${error.message}`);
    }

    // 3.4 全表扫描测试
    console.log("\n3.4 全表扫描测试");
    const scanLimit = Math.min(100000, Math.floor(dataSize / 100));
    console.log(`  扫描限制: ${scanLimit.toLocaleString()} 行`);
    const fullTableScanResult = await benchmarkFullTableScan(
        "snowflake",
        scanLimit,
    );
    const fullTableScanRecordCount = fullTableScanResult.recordCount ?? 0;
    console.log(`  响应时间: ${fullTableScanResult.duration.toFixed(2)} ms`);
    console.log(`  返回记录数: ${fullTableScanRecordCount.toLocaleString()}`);

    // 构建报告
    const report: PerformanceReport = {
        dataSize,
        insertPerformance: {
            duration: insertResult.duration,
            recordsPerSecond: insertResult.recordsPerSecond,
            batchSize: 500,
        },
        storageStats: {
            ...storageStats,
            bytesPerRow,
        },
        queryPerformance: {
            queryById: {
                avgDuration: queryByIdResult.duration,
                p50: queryByIdResult.percentiles.p50,
                p95: queryByIdResult.percentiles.p95,
                p99: queryByIdResult.percentiles.p99,
            },
            batchQuery: batchQueryResults.map((r) => ({
                batchSize: r.batchSize,
                avgDuration: r.duration,
                p50: r.percentiles.p50,
                p95: r.percentiles.p95,
                p99: r.percentiles.p99,
            })),
            rangeQuery: rangeQueryResult
                ? {
                    duration: rangeQueryResult.duration,
                    recordCount: rangeQueryResult.recordCount,
                }
                : {
                    duration: 0,
                    recordCount: 0,
                },
            fullTableScan: {
                duration: fullTableScanResult.duration,
                recordCount: fullTableScanRecordCount,
            },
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

    // 插入性能对比
    console.log("\n插入性能对比:");
    console.log("-".repeat(60));
    console.log(
        "数据量".padEnd(15) +
        "插入速度(条/秒)".padEnd(20) +
        "总耗时(秒)".padEnd(15) +
        "批次大小",
    );
    console.log("-".repeat(60));
    for (const report of reports) {
        console.log(
            `${report.dataSize.toLocaleString().padEnd(15)}` +
            `${report.insertPerformance.recordsPerSecond.toFixed(2).padEnd(20)}` +
            `${report.insertPerformance.duration.toFixed(2).padEnd(15)}` +
            `${report.insertPerformance.batchSize}`,
        );
    }

    // 存储性能对比
    console.log("\n存储性能对比:");
    console.log("-".repeat(60));
    console.log(
        "数据量".padEnd(15) +
        "表大小".padEnd(15) +
        "索引大小".padEnd(15) +
        "总大小".padEnd(15) +
        "每行字节数",
    );
    console.log("-".repeat(60));
    for (const report of reports) {
        console.log(
            `${report.dataSize.toLocaleString().padEnd(15)}` +
            `${report.storageStats.tableSize.padEnd(15)}` +
            `${report.storageStats.indexSize.padEnd(15)}` +
            `${report.storageStats.totalSize.padEnd(15)}` +
            `${report.storageStats.bytesPerRow.toFixed(2)}`,
        );
    }

    // 查询性能对比 - ID查询
    console.log("\nID查询性能对比 (平均响应时间 ms):");
    console.log("-".repeat(60));
    console.log(
        "数据量".padEnd(15) +
        "平均".padEnd(12) +
        "P50".padEnd(12) +
        "P95".padEnd(12) +
        "P99",
    );
    console.log("-".repeat(60));
    for (const report of reports) {
        const q = report.queryPerformance.queryById;
        console.log(
            `${report.dataSize.toLocaleString().padEnd(15)}` +
            `${q.avgDuration.toFixed(2).padEnd(12)}` +
            `${q.p50.toFixed(2).padEnd(12)}` +
            `${q.p95.toFixed(2).padEnd(12)}` +
            `${q.p99.toFixed(2)}`,
        );
    }

    // 查询性能对比 - 批量查询
    console.log("\n批量查询性能对比 (平均响应时间 ms):");
    console.log("-".repeat(60));
    const batchSizes = [10, 50, 100, 200, 500];
    for (const batchSize of batchSizes) {
        console.log(`\n批次大小: ${batchSize}`);
        console.log(
            "数据量".padEnd(15) +
            "平均".padEnd(12) +
            "P50".padEnd(12) +
            "P95".padEnd(12) +
            "P99",
        );
        console.log("-".repeat(60));
        for (const report of reports) {
            const batchResult = report.queryPerformance.batchQuery.find(
                (r) => r.batchSize === batchSize,
            );
            if (batchResult) {
                console.log(
                    `${report.dataSize.toLocaleString().padEnd(15)}` +
                    `${batchResult.avgDuration.toFixed(2).padEnd(12)}` +
                    `${batchResult.p50.toFixed(2).padEnd(12)}` +
                    `${batchResult.p95.toFixed(2).padEnd(12)}` +
                    `${batchResult.p99.toFixed(2)}`,
                );
            }
        }
    }

    // 范围查询和全表扫描对比
    console.log("\n范围查询和全表扫描性能对比:");
    console.log("-".repeat(60));
    console.log(
        "数据量".padEnd(15) +
        "范围查询(ms)".padEnd(18) +
        "全表扫描(ms)".padEnd(18) +
        "范围查询记录数",
    );
    console.log("-".repeat(60));
    for (const report of reports) {
        console.log(
            `${report.dataSize.toLocaleString().padEnd(15)}` +
            `${report.queryPerformance.rangeQuery.duration.toFixed(2).padEnd(18)}` +
            `${report.queryPerformance.fullTableScan.duration.toFixed(2).padEnd(18)}` +
            `${report.queryPerformance.rangeQuery.recordCount.toLocaleString()}`,
        );
    }
}

// 主测试函数
export async function runSnowflakeLargeScaleBenchmark() {
    console.log("========================================");
    console.log("Snowflake 表大规模性能测试");
    console.log("========================================");
    console.log("测试数据量: 1000万、2000万、5000万行记录");
    console.log("测试内容: 插入性能、存储性能、查询性能");
    console.log("========================================\n");

    const dataSizes = [10_000_000, 20_000_000, 50_000_000];
    const reports: PerformanceReport[] = [];

    try {
        for (const dataSize of dataSizes) {
            const report = await runBenchmarkForDataSize(dataSize);
            reports.push(report);

            // 在测试之间添加分隔
            console.log("\n" + "=".repeat(60));
            console.log(`完成测试: ${dataSize.toLocaleString()} 行记录`);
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
    runSnowflakeLargeScaleBenchmark()
        .then(() => {
            process.exit(0);
        })
        .catch((error) => {
            console.error("测试失败:", error);
            process.exit(1);
        });
}
