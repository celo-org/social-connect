export enum CombinerEndpoint {
  STATUS = '/status',
  PNP_QUOTA = '/quotaStatus',
  PNP_SIGN = '/sign',
}

/** The endpoints `queryOdis` posts a signed PNP request to. */
export type OdisQueryEndpoint = CombinerEndpoint.PNP_QUOTA | CombinerEndpoint.PNP_SIGN
