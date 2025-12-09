import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import 'dotenv/config';
import * as schema from './schema';

// 针对2核4G服务器优化连接池配置
const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 5, // 最大连接数，2核4G服务器使用较小值
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
});

export const db = drizzle(pool, { schema });
export { schema };

