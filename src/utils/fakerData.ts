import { faker } from "@faker-js/faker";
import type { usersSnowflake, usersUuidV4, usersUuidV7 } from "../db/schema";
import generateUID from "../lib/snowflake/generateSnowflakeId";
import generateUUIDV4 from "../lib/uuid/generateUUIDV4";
import generateUUIDV7 from "../lib/uuid/generateUUIDV7";

const generateDescription = (): string => {
    const text = faker.lorem.paragraphs(1);
    return text;
};

// 生成UUID V4数据
export const generateUuidV4Data = (): typeof usersUuidV4.$inferInsert => {
    return {
        id: generateUUIDV4(),
        name: faker.person.fullName(),
        email: faker.internet.email(),
        address: faker.location.streetAddress({ useFullAddress: true }),
        phone: faker.phone.number(),
        description: generateDescription(),
        createdAt: new Date(),
        updatedAt: new Date(),
    };
};

// 生成UUID V7数据
export const generateUuidV7Data = (): typeof usersUuidV7.$inferInsert => {
    return {
        id: generateUUIDV7(),
        name: faker.person.fullName(),
        email: faker.internet.email(),
        address: faker.location.streetAddress({ useFullAddress: true }),
        phone: faker.phone.number(),
        description: generateDescription(),
        createdAt: new Date(),
        updatedAt: new Date(),
    };
};

// 生成Snowflake数据
export const generateSnowflakeData = (): typeof usersSnowflake.$inferInsert => {
    return {
        id: generateUID.NextBigId(),
        name: faker.person.fullName(),
        email: faker.internet.email(),
        address: faker.location.streetAddress({ useFullAddress: true }),
        phone: faker.phone.number(),
        description: generateDescription(),
        createdAt: new Date(),
        updatedAt: new Date(),
    };
};

// 批量生成UUID V4数据
export const generateBatchUuidV4Data = (
    count: number,
): Array<typeof usersUuidV4.$inferInsert> => {
    return Array.from({ length: count }, () => generateUuidV4Data());
};

// 批量生成UUID V7数据
export const generateBatchUuidV7Data = (
    count: number,
): Array<typeof usersUuidV7.$inferInsert> => {
    return Array.from({ length: count }, () => generateUuidV7Data());
};

// 批量生成Snowflake数据
export const generateBatchSnowflakeData = (
    count: number,
): Array<typeof usersSnowflake.$inferInsert> => {
    return Array.from({ length: count }, () => generateSnowflakeData());
};
