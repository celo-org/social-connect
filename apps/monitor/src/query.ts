import { AuthSigner, getServiceContext, OdisContextName, OdisUtils } from '@celo/identity'
import { defineString } from 'firebase-functions/params'
import { Address } from 'viem'
import { generatePrivateKey } from 'viem/accounts'
import { genSessionID, rootLogger } from './logger'
import {
  accountFromPrivateKey,
  dekAuthSigner,
  generateRandomPhoneNumber,
  PRIVATE_KEY,
  requestAddress,
} from './resources'

const getLogger = () => rootLogger('odis-monitor')

const defaultPhoneNumber = defineString('PHONE_NUMBER')

export type ChainInfo = {
  rpcURL: string
  chainID: number
}

export const queryOdisForSalt = async (
  blockchainProvider: ChainInfo,
  contextName: OdisContextName,
  timeoutMs: number = 10000,
  useDEK: boolean = false,
  privateKey?: string,
  privateKeyPercentage: number = 100,
) => {
  const serviceContext = getServiceContext(contextName)
  getLogger().debug(
    {
      contextName,
      blockchainProvider,
      serviceContext: {
        odisUrl: serviceContext.odisUrl,
        odisPubKey: serviceContext.odisPubKey,
      },
      useDEK,
    },
    'Querying ODIS for salt',
  )

  const { accountAddress, authSigner, phoneNumber } = await getAuthSignerAndAccount(
    blockchainProvider,
    useDEK,
    privateKey,
    privateKeyPercentage,
  )

  const abortController = new AbortController()
  const timeout = setTimeout(() => {
    abortController.abort()
    getLogger().warn(`ODIS salt request timed out after ${timeoutMs} ms`)
  }, timeoutMs)
  try {
    const res = await OdisUtils.Identifier.getObfuscatedIdentifier(
      phoneNumber,
      OdisUtils.Identifier.IdentifierPrefix.PHONE_NUMBER,
      accountAddress,
      authSigner,
      serviceContext,
      { sessionID: genSessionID(), signal: abortController.signal },
    )
    clearTimeout(timeout)

    return res
  } catch (error) {
    clearTimeout(timeout)
    throw error
  }
}

export const queryOdisForQuota = async (
  blockchainProvider: ChainInfo,
  contextName: OdisContextName,
  timeoutMs: number = 10000,
  privateKey?: string,
  privateKeyPercentage: number = 100,
) => {
  const serviceContext = getServiceContext(contextName)
  getLogger().debug(
    {
      contextName,
      blockchainProvider,
      serviceContext: {
        odisUrl: serviceContext.odisUrl,
        odisPubKey: serviceContext.odisPubKey,
      },
    },
    'Querying ODIS for quota',
  )

  if (!privateKey || Math.random() > privateKeyPercentage * 0.01) {
    privateKey = generatePrivateKey()
  }

  const account = accountFromPrivateKey(privateKey)

  const accountAddress = requestAddress(account)

  const authSigner: AuthSigner = {
    authenticationMethod: OdisUtils.Query.AuthenticationMethod.WALLET_KEY,
    sign191: async ({ message }) => account.signMessage({ message }),
  }

  const abortController = new AbortController()
  const timeout = setTimeout(() => {
    abortController.abort()
  }, timeoutMs)

  try {
    const res = await OdisUtils.Quota.getPnpQuotaStatus(
      accountAddress,
      authSigner,
      serviceContext,
      {
        signal: abortController.signal,
      },
    )

    clearTimeout(timeout)

    return res
  } catch (error) {
    clearTimeout(timeout)
    throw error
  }
}

async function getAuthSignerAndAccount(
  blockchainProvider: ChainInfo,
  useDEK: boolean,
  privateKey: string | undefined,
  privateKeyPercentage: number,
) {
  let authSigner: AuthSigner
  let accountAddress: Address
  let phoneNumber: string

  if (useDEK) {
    // im not sure why this is like this
    if (!privateKey || Math.random() > privateKeyPercentage * 0.01) {
      privateKey = PRIVATE_KEY
    }
    accountAddress = requestAddress(accountFromPrivateKey(privateKey))
    authSigner = dekAuthSigner(0)
    phoneNumber = generateRandomPhoneNumber()
  } else {
    // im not sure why this is like this.
    if (!privateKey || Math.random() > privateKeyPercentage * 0.01) {
      privateKey = generatePrivateKey()
    }
    const account = accountFromPrivateKey(privateKey)
    accountAddress = requestAddress(account)

    authSigner = {
      authenticationMethod: OdisUtils.Query.AuthenticationMethod.WALLET_KEY,
      sign191: async ({ message }) => account.signMessage({ message }),
    }
    phoneNumber = defaultPhoneNumber.value() || generateRandomPhoneNumber()
  }
  return { accountAddress, authSigner, phoneNumber }
}
