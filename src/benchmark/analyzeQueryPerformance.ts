import * as dotenv from 'dotenv';
import { eq, sql } from "drizzle-orm";
import { db } from "../db";
import { usersSnowflake, usersUuidV4, usersUuidV7 } from "../db/schema";

dotenv.config({ path: '.env' });

/**
 * 分析查询性能差异的原因
 */
export async function analyzeQueryPerformance() {
    console.log("\n========================================");
    console.log("查询性能分析");
    console.log("========================================\n");

    // 1. 检查索引统计信息
    console.log("1. 索引统计信息:");
    console.log("----------------------------------------");

    const indexStats = await db.execute(sql`
    SELECT 
      schemaname,
      relname as tablename,
      indexrelname as indexname,
      idx_scan as index_scans,
      idx_tup_read as tuples_read,
      idx_tup_fetch as tuples_fetched,
      pg_size_pretty(pg_relation_size(indexrelid)) as index_size
    FROM pg_stat_user_indexes
    WHERE relname IN ('users_uuid_v4', 'users_uuid_v7', 'users_snowflake')
    ORDER BY relname, indexrelname;
  `);

    console.table(indexStats.rows);

    // 2. 检查表统计信息
    console.log("\n2. 表统计信息:");
    console.log("----------------------------------------");

    const tableStats = await db.execute(sql`
    SELECT 
      schemaname,
      relname as tablename,
      n_live_tup as live_tuples,
      n_dead_tup as dead_tuples,
      last_vacuum,
      last_autovacuum,
      last_analyze,
      last_autoanalyze
    FROM pg_stat_user_tables
    WHERE relname IN ('users_uuid_v4', 'users_uuid_v7', 'users_snowflake')
    ORDER BY relname;
  `);

    console.table(tableStats.rows);

    // 3. 分析查询计划 - UUID V4
    console.log("\n3. UUID V4 查询计划分析:");
    console.log("----------------------------------------");

    const uuidV4Sample = await db
        .select({ id: usersUuidV4.id })
        .from(usersUuidV4)
        .limit(1);

    if (uuidV4Sample.length > 0) {
        const explainV4 = await db.execute(sql`
      EXPLAIN (ANALYZE, BUFFERS, VERBOSE)
      SELECT * FROM users_uuid_v4 WHERE id = ${uuidV4Sample[0].id};
    `);
        console.log("UUID V4 查询计划:");
        explainV4.rows.forEach((row: any) => {
            console.log(row["QUERY PLAN"]);
        });
    }

    // 4. 分析查询计划 - UUID V7
    console.log("\n4. UUID V7 查询计划分析:");
    console.log("----------------------------------------");

    const uuidV7Sample = await db
        .select({ id: usersUuidV7.id })
        .from(usersUuidV7)
        .limit(1);

    if (uuidV7Sample.length > 0) {
        const explainV7 = await db.execute(sql`
      EXPLAIN (ANALYZE, BUFFERS, VERBOSE)
      SELECT * FROM users_uuid_v7 WHERE id = ${uuidV7Sample[0].id};
    `);
        console.log("UUID V7 查询计划:");
        explainV7.rows.forEach((row: any) => {
            console.log(row["QUERY PLAN"]);
        });
    }

    // 5. 分析查询计划 - Snowflake
    console.log("\n5. Snowflake 查询计划分析:");
    console.log("----------------------------------------");

    const snowflakeSample = await db
        .select({ id: usersSnowflake.id })
        .from(usersSnowflake)
        .limit(1);

    if (snowflakeSample.length > 0) {
        const explainSnowflake = await db.execute(sql`
      EXPLAIN (ANALYZE, BUFFERS, VERBOSE)
      SELECT * FROM users_snowflake WHERE id = ${snowflakeSample[0].id};
    `);
        console.log("Snowflake 查询计划:");
        explainSnowflake.rows.forEach((row: any) => {
            console.log(row["QUERY PLAN"]);
        });
    }

    // 6. 检查索引类型和配置
    console.log("\n6. 索引类型和配置:");
    console.log("----------------------------------------");

    const indexInfo = await db.execute(sql`
    SELECT
      t.tablename,
      i.indexname,
      i.indexdef,
      pg_size_pretty(pg_relation_size(i.indexname::regclass)) as index_size,
      am.amname as index_type
    FROM pg_indexes i
    JOIN pg_tables t ON i.tablename = t.tablename
    JOIN pg_class c ON c.relname = i.indexname
    JOIN pg_am am ON am.oid = c.relam
    WHERE i.tablename IN ('users_uuid_v4', 'users_uuid_v7', 'users_snowflake')
    ORDER BY t.tablename, i.indexname;
  `);

    console.table(indexInfo.rows);

    // 7. 检查数据分布（仅对 snowflake）
    console.log("\n7. Snowflake ID 数据分布分析:");
    console.log("----------------------------------------");

    const snowflakeDistribution = await db.execute(sql`
    SELECT
      MIN(id) as min_id,
      MAX(id) as max_id,
      MAX(id) - MIN(id) as id_range,
      COUNT(*) as total_rows,
      COUNT(DISTINCT id) as distinct_ids,
      AVG(id) as avg_id,
      PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY id) as median_id
    FROM users_snowflake;
  `);

    console.table(snowflakeDistribution.rows);

    // 8. 检查索引选择性
    console.log("\n8. 索引选择性分析:");
    console.log("----------------------------------------");

    const selectivity = await db.execute(sql`
    SELECT
      'users_uuid_v4' as table_name,
      (SELECT COUNT(DISTINCT id) FROM users_uuid_v4)::float / 
      (SELECT COUNT(*) FROM users_uuid_v4)::float as selectivity
    UNION ALL
    SELECT
      'users_uuid_v7' as table_name,
      (SELECT COUNT(DISTINCT id) FROM users_uuid_v7)::float / 
      (SELECT COUNT(*) FROM users_uuid_v7)::float as selectivity
    UNION ALL
    SELECT
      'users_snowflake' as table_name,
      (SELECT COUNT(DISTINCT id) FROM users_snowflake)::float / 
      (SELECT COUNT(*) FROM users_snowflake)::float as selectivity;
  `);

    console.table(selectivity.rows);

    console.log("\n========================================");
    console.log("分析完成");
    console.log("========================================\n");
}

// 如果直接运行此文件，执行分析
if (require.main === module) {
    analyzeQueryPerformance()
        .then(() => {
            process.exit(0);
        })
        .catch((error) => {
            console.error('分析失败:', error);
            process.exit(1);
        });
}
