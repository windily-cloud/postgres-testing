import { eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db } from "../db";
import { usersSnowflake, usersUuidV4, usersUuidV7 } from "../db/schema";

interface QueryResult {
    tableName: string;
    queryType: string;
    duration: number;
    recordCount?: number;
}

// 计算百分位数
function calculatePercentile(times: number[], percentile: number): number {
    const sorted = [...times].sort((a, b) => a - b);
    const index = Math.ceil((sorted.length * percentile) / 100) - 1;
    return sorted[Math.max(0, index)];
}

// 根据ID查询性能测试
export async function benchmarkQueryById(
    tableName: "uuid_v4" | "uuid_v7" | "snowflake",
    sampleSize: number = 1000,
): Promise<
    QueryResult & { percentiles: { p50: number; p95: number; p99: number } }
> {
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

    const table = getTable();

    // 获取随机ID样本
    const sampleIds = await db
        .select({ id: table.id })
        .from(table)
        .limit(sampleSize);

    if (sampleIds.length === 0) {
        throw new Error(`表 ${tableName} 中没有数据`);
    }

    const queryTimes: number[] = [];

    // 执行查询并记录时间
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

    return {
        tableName,
        queryType: "query_by_id",
        duration: avgDuration,
        recordCount: sampleSize,
        percentiles: { p50, p95, p99 },
    };
}

// 范围查询性能测试（仅适用于Snowflake，因为它是数字类型）
export async function benchmarkRangeQuery(
    tableName: "snowflake",
    rangeSize: number = 10000,
): Promise<QueryResult> {
    if (tableName !== "snowflake") {
        throw new Error("范围查询仅适用于Snowflake表");
    }

    const table = usersSnowflake;

    // 直接在 SQL 中执行完整的范围查询，避免 JavaScript 大数精度问题
    // 使用子查询在 SQL 中计算范围起始值，然后直接执行范围查询
    const startTime = process.hrtime.bigint();

    // 使用原始 SQL 查询，完全在数据库端处理大整数
    const result = await db.execute(sql`
    SELECT id, name, email, address, phone, description, created_at, updated_at
    FROM ${table}
    WHERE id >= (
      SELECT (MIN(id) + (MAX(id) - MIN(id)) / 2)::bigint
      FROM ${table}
    )
    LIMIT ${rangeSize}
  `);

    const endTime = process.hrtime.bigint();

    const duration = Number(endTime - startTime) / 1_000_000; // 转换为毫秒

    return {
        tableName,
        queryType: "range_query",
        duration,
        recordCount: result.rows.length,
    };
}

// 批量查询性能测试（使用IN子句）
export async function benchmarkBatchQuery(
    tableName: "uuid_v4" | "uuid_v7" | "snowflake",
    batchSizes: number[] = [10, 50, 100, 200, 500],
    totalSamples: number = 1000,
): Promise<
    Array<
        QueryResult & {
            batchSize: number;
            percentiles: { p50: number; p95: number; p99: number };
        }
    >
> {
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

    const table = getTable();

    // 获取随机ID样本
    const sampleIds = await db
        .select({ id: table.id })
        .from(table)
        .limit(totalSamples);

    if (sampleIds.length === 0) {
        throw new Error(`表 ${tableName} 中没有数据`);
    }

    const results: Array<
        QueryResult & {
            batchSize: number;
            percentiles: { p50: number; p95: number; p99: number };
        }
    > = [];

    // 对每个批次大小进行测试
    for (const batchSize of batchSizes) {
        if (batchSize > sampleIds.length) {
            continue; // 跳过超过样本数量的批次大小
        }

        const queryTimes: number[] = [];
        const idArray = sampleIds.map((item) => item.id);

        // 将样本ID分成多个批次
        const batches: Array<typeof idArray> = [];
        for (let i = 0; i < idArray.length; i += batchSize) {
            batches.push(idArray.slice(i, i + batchSize));
        }

        // 执行批量查询并记录时间
        for (const batch of batches) {
            const startTime = process.hrtime.bigint();
            await db.select().from(table).where(inArray(table.id, batch));
            const endTime = process.hrtime.bigint();
            const duration = Number(endTime - startTime) / 1_000_000; // 转换为毫秒
            queryTimes.push(duration);
        }

        if (queryTimes.length === 0) {
            continue;
        }

        const avgDuration =
            queryTimes.reduce((a, b) => a + b, 0) / queryTimes.length;
        const p50 = calculatePercentile(queryTimes, 50);
        const p95 = calculatePercentile(queryTimes, 95);
        const p99 = calculatePercentile(queryTimes, 99);

        results.push({
            tableName,
            queryType: "batch_query",
            duration: avgDuration,
            recordCount: batches.length * batchSize,
            batchSize,
            percentiles: { p50, p95, p99 },
        });
    }

    return results;
}

// 全表扫描性能测试
export async function benchmarkFullTableScan(
    tableName: "uuid_v4" | "uuid_v7" | "snowflake",
    limit: number = 10000,
): Promise<QueryResult> {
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

    const table = getTable();

    const startTime = process.hrtime.bigint();
    const result = await db.select().from(table).limit(limit);
    const endTime = process.hrtime.bigint();

    const duration = Number(endTime - startTime) / 1_000_000; // 转换为毫秒

    return {
        tableName,
        queryType: "full_table_scan",
        duration,
        recordCount: result.length,
    };
}
