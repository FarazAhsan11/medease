export type IceServer = {
  urls: string | string[];
  username?: string;
  credential?: string;
};

// A free STUN server lets two browsers find each other. Used alone only when
// relay credentials can't be had, so calls still work where a direct
// connection is possible.
export const STUN_ONLY: IceServer[] = [
  { urls: ["stun:stun.cloudflare.com:3478"] },
];
