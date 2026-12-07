// The signer endpoints these tests call. Clients call the combiner, so the SDK has no names for
// these.
export enum SignerEndpoint {
  STATUS = '/status',
  PNP_QUOTA = '/quotaStatus',
  PNP_SIGN = '/sign',
}
