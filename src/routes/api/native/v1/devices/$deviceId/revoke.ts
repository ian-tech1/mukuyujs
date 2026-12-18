import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { revokeNativeDevice } from "@/lib/native-sync/auth";
import {
  bearerDeviceToken,
  handleNativeRequest,
  readOptionalNativeJsonBody,
} from "@/lib/native-sync/http";

export const Route = createFileRoute("/api/native/v1/devices/$deviceId/revoke")({
  server: {
    handlers: {
      POST: async ({ request, params }) =>
        handleNativeRequest(async () => {
          await readOptionalNativeJsonBody(request, 16_384);
          return revokeNativeDevice(
            await getSql(),
            bearerDeviceToken(request),
            params.deviceId,
          );
        }),
    },
  },
});
