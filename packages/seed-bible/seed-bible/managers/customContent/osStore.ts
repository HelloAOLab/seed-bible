import type { CasualOSManager } from "../OsManager";
import type { ContentRecordStore } from "./publish";

/** The SDK's data calls, in the shape the shared publishing code expects. */
export function contentStoreFor(os: CasualOSManager): ContentRecordStore {
  const result = (value: {
    success: boolean;
    errorCode?: unknown;
    errorMessage?: unknown;
    data?: unknown;
  }) =>
    value.success
      ? { success: true as const, data: value.data }
      : {
          success: false as const,
          errorCode: String(value.errorCode ?? "server_error"),
          errorMessage:
            typeof value.errorMessage === "string"
              ? value.errorMessage
              : undefined,
        };
  return {
    getData: async (record, address) =>
      result(await os.getData(record, address)),
    recordData: async (record, address, data, marker) =>
      result(await os.recordData(record, address, data, { marker })),
    eraseData: async (record, address) =>
      result(await os.eraseData(record, address)),
    listByMarker: async (record, marker) =>
      (await os.listAllDataByMarker(record, marker)).items,
  };
}
