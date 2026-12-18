import { admin } from "../config/firebaseInit";
import { DriveWorkgroupConfig, isDriveWorkgroup, WorkgroupRegistry } from "./workgroupRegistry";
export { isDriveWorkgroup } from "./workgroupRegistry";

const registry = new WorkgroupRegistry(
  async () => (await admin.database().ref("workgroups").once("value")).val(),
  (code, firebaseKeys) => console.warn("[workgroups]", code, { firebaseKeys })
);

export const invalidateWorkgroupConfigCache = (): void => registry.invalidate();
export const listWorkgroups = () => registry.list();
export const getWorkgroupByChatId = (chatId: number | string) => registry.byChatId(chatId);
export const getWorkgroupByName = (name: string) => registry.byName(name);

export async function listDriveWorkgroups(): Promise<DriveWorkgroupConfig[]> {
  return (await registry.list()).filter(isDriveWorkgroup);
}

export async function getWorkgroupConfig(chatId: number | string): Promise<DriveWorkgroupConfig | undefined> {
  const group = await registry.byChatId(chatId);
  return group && isDriveWorkgroup(group) ? group : undefined;
}
