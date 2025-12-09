import { snowflakeIdv1 } from './snowflakeIdv1'

const WorkerId = 1
const baseTime = new Date('2024-10-01').getTime()
const generateUID = new snowflakeIdv1({ workerId: WorkerId, baseTime })

export default generateUID
