import * as dotenv from "dotenv";
import { analyzeQueryPerformance } from "./analyzeQueryPerformance";
import { getAllIndexStats, getIndexDetails } from "./indexBenchmark";
import {
    benchmarkInsert,
    benchmarkInsertWithDifferentBatchSizes,
} from "./insertBenchmark";
import {
    benchmarkBatchQuery,
    benchmarkFullTableScan,
    benchmarkQueryById,
    benchmarkRangeQuery,
} from "./queryBenchmark";

dotenv.config({ path: ".env" });

interface BenchmarkReport {
    insertResults: any[];
    queryResults: any[];
    indexStats: any[];
    timestamp: string;
}

async function runBenchmarks() {
    console.log("========================================");
    console.log("PostgreSQL 性能测试开始");
    console.log("========================================\n");

    const report: BenchmarkReport = {
        insertResults: [],
        queryResults: [],
        indexStats: [],
        timestamp: new Date().toISOString(),
    };

    // 测试配置 - 针对2核4G服务器优化
    const testRecords = parseInt(process.env.TEST_RECORDS || "10000", 10); // 默认1万条
    const batchSizes = [50, 100, 200, 500]; // 使用较小的批次大小，避免参数过多

    try {
        // 1. 插入性能测试
        console.log("1. 插入性能测试");
        console.log("----------------------------------------");
        console.log(`测试数据量: ${testRecords} 条\n`);

        const tables: Array<"uuid_v4" | "uuid_v7" | "snowflake"> = [
            "uuid_v4",
            "uuid_v7",
            "snowflake",
        ];

        for (const table of tables) {
            console.log(`\n测试表: ${table}`);
            const results = await benchmarkInsertWithDifferentBatchSizes(
                table,
                testRecords,
                batchSizes,
            );
            report.insertResults.push(...results);

            // 显示最佳批次大小
            const bestResult = results.reduce((best, current) =>
                current.recordsPerSecond > best.recordsPerSecond ? current : best,
            );
            console.log(
                `\n最佳性能: 批次大小 ${bestResult.batchSize}, ${bestResult.recordsPerSecond.toFixed(2)} 条/秒`,
            );
        }

        // 2. 查询性能测试
        console.log("\n\n2. 查询性能测试");
        console.log("----------------------------------------");

        const querySampleSize = Math.min(1000, Math.floor(testRecords / 100));

        for (const table of tables) {
            console.log(`\n测试表: ${table}`);

            // ID查询测试
            console.log("  执行ID查询测试...");
            const queryResult = await benchmarkQueryById(table, querySampleSize);
            report.queryResults.push(queryResult);
            console.log(`  平均响应时间: ${queryResult.duration.toFixed(2)} ms`);
            console.log(`  P50: ${queryResult.percentiles.p50.toFixed(2)} ms`);
            console.log(`  P95: ${queryResult.percentiles.p95.toFixed(2)} ms`);
            console.log(`  P99: ${queryResult.percentiles.p99.toFixed(2)} ms`);

            // 批量查询测试
            console.log("  执行批量查询测试...");
            const batchSizes = [10, 50, 100, 200, 500];
            const batchResults = await benchmarkBatchQuery(
                table,
                batchSizes,
                querySampleSize,
            );
            report.queryResults.push(...batchResults);
            for (const batchResult of batchResults) {
                console.log(
                    `    批次大小 ${batchResult.batchSize}: 平均 ${batchResult.duration.toFixed(2)} ms (P50: ${batchResult.percentiles.p50.toFixed(2)} ms, P95: ${batchResult.percentiles.p95.toFixed(2)} ms, P99: ${batchResult.percentiles.p99.toFixed(2)} ms)`,
                );
            }

            // 全表扫描测试
            console.log("  执行全表扫描测试...");
            const scanResult = await benchmarkFullTableScan(table, 10000);
            report.queryResults.push(scanResult);
            console.log(`  响应时间: ${scanResult.duration.toFixed(2)} ms`);
        }

        // Snowflake范围查询测试
        console.log("\n  执行Snowflake范围查询测试...");
        try {
            const rangeResult = await benchmarkRangeQuery("snowflake", 10000);
            report.queryResults.push(rangeResult);
            console.log(`  响应时间: ${rangeResult.duration.toFixed(2)} ms`);
            console.log(`  返回记录数: ${rangeResult.recordCount}`);
        } catch (error) {
            console.log(`  范围查询测试跳过: ${error}`);
        }

        // 3. 索引和存储统计
        console.log("\n\n3. 索引和存储统计");
        console.log("----------------------------------------");

        const indexStats = await getAllIndexStats();
        report.indexStats = indexStats;

        for (const stat of indexStats) {
            console.log(`\n表: ${stat.tableName}`);
            console.log(`  行数: ${stat.rowCount.toLocaleString()}`);
            console.log(`  表大小: ${stat.tableSize}`);
            console.log(`  索引大小: ${stat.indexSize}`);
            console.log(`  总大小: ${stat.totalSize}`);

            // 获取索引详情
            try {
                const details = await getIndexDetails(stat.tableName as any);
                if (details.length > 0) {
                    console.log("  索引详情:");
                    for (const detail of details) {
                        console.log(
                            `    - ${detail.indexname}: ${detail.index_size || "N/A"}`,
                        );
                    }
                }
            } catch (error) {
                // 忽略索引详情错误
            }
        }

        // 4. 生成报告摘要
        console.log("\n\n========================================");
        console.log("性能测试报告摘要");
        console.log("========================================");

        // 插入性能对比
        console.log("\n插入性能对比 (条/秒):");
        const insertSummary: Record<string, number> = {};
        for (const result of report.insertResults) {
            if (!insertSummary[result.tableName]) {
                insertSummary[result.tableName] = 0;
            }
            insertSummary[result.tableName] = Math.max(
                insertSummary[result.tableName],
                result.recordsPerSecond,
            );
        }
        for (const [table, speed] of Object.entries(insertSummary)) {
            console.log(`  ${table}: ${speed.toFixed(2)} 条/秒`);
        }

        // 查询性能对比
        console.log("\n查询性能对比 (平均响应时间 ms):");
        const querySummary: Record<string, number> = {};
        for (const result of report.queryResults) {
            if (result.queryType === "query_by_id") {
                querySummary[result.tableName] = result.duration;
            }
        }
        for (const [table, duration] of Object.entries(querySummary)) {
            console.log(`  ${table}: ${duration.toFixed(2)} ms`);
        }

        // 批量查询性能对比
        console.log("\n批量查询性能对比 (平均响应时间 ms):");
        const batchQuerySummary: Record<
            string,
            Array<{ batchSize: number; duration: number }>
        > = {};
        for (const result of report.queryResults) {
            if (result.queryType === "batch_query") {
                if (!batchQuerySummary[result.tableName]) {
                    batchQuerySummary[result.tableName] = [];
                }
                batchQuerySummary[result.tableName].push({
                    batchSize: (result as any).batchSize,
                    duration: result.duration,
                });
            }
        }
        for (const [table, results] of Object.entries(batchQuerySummary)) {
            console.log(`  ${table}:`);
            for (const result of results.sort((a, b) => a.batchSize - b.batchSize)) {
                console.log(
                    `    批次大小 ${result.batchSize}: ${result.duration.toFixed(2)} ms`,
                );
            }
        }

        // 存储大小对比
        console.log("\n存储大小对比:");
        for (const stat of report.indexStats) {
            console.log(
                `  ${stat.tableName}: ${stat.totalSize} (表: ${stat.tableSize}, 索引: ${stat.indexSize})`,
            );
        }

        console.log("\n========================================");
        console.log("测试完成");
        console.log("========================================\n");

        // 如果设置了 ANALYZE_QUERY 环境变量，运行详细分析
        if (process.env.ANALYZE_QUERY === "true") {
            await analyzeQueryPerformance();
        }

        return report;
    } catch (error) {
        console.error("测试过程中发生错误:", error);
        throw error;
    }
}

// 运行测试
if (require.main === module) {
    runBenchmarks()
        .then(() => {
            process.exit(0);
        })
        .catch((error) => {
            console.error("测试失败:", error);
            process.exit(1);
        });
}

export { runBenchmarks };
