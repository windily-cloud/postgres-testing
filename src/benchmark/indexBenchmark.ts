import { db } from '../db';
import { sql } from 'drizzle-orm';

interface IndexStats {
  tableName: string;
  tableSize: string;
  indexSize: string;
  totalSize: string;
  rowCount: number;
}

// 获取表的索引和大小统计信息
export async function getIndexStats(
  tableName: 'uuid_v4' | 'snowflake' | 'uuid_v7'
): Promise<IndexStats> {
  const fullTableName = `users_${tableName}`;

  const stats = await db.execute(sql`
    SELECT 
      pg_size_pretty(pg_total_relation_size(${sql.raw(`'${fullTableName}'`)})) as total_size,
      pg_size_pretty(pg_relation_size(${sql.raw(`'${fullTableName}'`)})) as table_size,
      pg_size_pretty(pg_total_relation_size(${sql.raw(`'${fullTableName}'`)}) - 
                     pg_relation_size(${sql.raw(`'${fullTableName}'`)})) as index_size,
      (SELECT COUNT(*) FROM ${sql.raw(fullTableName)}) as row_count
  `);

  const result = stats.rows[0] as any;

  return {
    tableName,
    tableSize: result.table_size || '0 bytes',
    indexSize: result.index_size || '0 bytes',
    totalSize: result.total_size || '0 bytes',
    rowCount: parseInt(result.row_count || '0', 10),
  };
}

// 获取所有表的索引统计
export async function getAllIndexStats(): Promise<IndexStats[]> {
  const tables: Array<'uuid_v4' | 'uuid_v7' | 'snowflake'> = ['uuid_v4', 'uuid_v7', 'snowflake'];
  const results: IndexStats[] = [];

  for (const table of tables) {
    try {
      const stats = await getIndexStats(table);
      results.push(stats);
    } catch (error) {
      console.error(`获取表 ${table} 的统计信息失败:`, error);
    }
  }

  return results;
}

// 获取索引详细信息
export async function getIndexDetails(
  tableName: 'uuid_v4' | 'uuid_v7' | 'snowflake'
): Promise<any[]> {
  const fullTableName = `users_${tableName}`;

  const indexes = await db.execute(sql`
    SELECT
      indexname,
      pg_size_pretty(pg_relation_size(indexname::regclass)) as index_size,
      idx_scan as index_scans,
      idx_tup_read as tuples_read,
      idx_tup_fetch as tuples_fetched
    FROM pg_indexes
    LEFT JOIN pg_stat_user_indexes ON pg_indexes.indexname = pg_stat_user_indexes.indexname
    WHERE tablename = ${fullTableName}
    ORDER BY pg_relation_size(indexname::regclass) DESC
  `);

  return indexes.rows;
}

