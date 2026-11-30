export const DEFAULT_ISSUING_ORGANIZATION_URL = 'https://www.linkedin.com/company/googlegemini/';
export const DEFAULT_ISSUING_ORGANIZATION_NAME = 'Google Gemini';

const KNOWN_LINKEDIN_COMPANY_NAMES: Record<string, string> = {
  googlegemini: 'Google Gemini',
  google: 'Google',
  googledeepmind: 'Google DeepMind',
  'google-cloud': 'Google Cloud',
  'google-developers': 'Google Developers'
};

export interface ParsedIssuingOrganization {
  raw: string;
  displayName: string;
  companyUrl?: string;
  organizationId?: string;
  isUrl: boolean;
}

function slugToTitle(slug: string): string {
  const normalized = slug.toLowerCase().trim();
  if (KNOWN_LINKEDIN_COMPANY_NAMES[normalized]) {
    return KNOWN_LINKEDIN_COMPANY_NAMES[normalized];
  }
  return slug
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

/**
 * Resolves either an organization name (e.g. "Google Gemini", "Acme Academy")
 * or a LinkedIn company/school URL (e.g. "https://www.linkedin.com/company/googlegemini/")
 * or numeric LinkedIn organization ID into display name + URL + LinkedIn parameters.
 */
export function parseIssuingOrganization(rawInput?: string): ParsedIssuingOrganization {
  const trimmed = (rawInput || '').trim() || DEFAULT_ISSUING_ORGANIZATION_URL;

  // 1. Numeric LinkedIn company ID
  if (/^\d{4,15}$/.test(trimmed)) {
    return {
      raw: trimmed,
      displayName: DEFAULT_ISSUING_ORGANIZATION_NAME,
      companyUrl: `https://www.linkedin.com/company/${trimmed}/`,
      organizationId: trimmed,
      isUrl: false
    };
  }

  // 2. LinkedIn company / school URL
  const liMatch = trimmed.match(
    /(?:https?:\/\/)?(?:[a-z0-9-]+\.)?linkedin\.com\/(?:company|school)\/([^/?#\s]+)/i
  );
  if (liMatch && liMatch[1]) {
    const slug = decodeURIComponent(liMatch[1]).replace(/\/+$/, '');
    const normalizedUrl = trimmed.startsWith('http')
      ? trimmed
      : `https://www.linkedin.com/company/${slug}/`;
    const isNumericSlug = /^\d{4,15}$/.test(slug);
    return {
      raw: normalizedUrl,
      displayName: isNumericSlug ? DEFAULT_ISSUING_ORGANIZATION_NAME : slugToTitle(slug),
      companyUrl: normalizedUrl,
      ...(isNumericSlug ? { organizationId: slug } : {}),
      isUrl: true
    };
  }

  // 3. Any generic URL fallback
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const lastSeg = parsed.pathname.split('/').filter(Boolean).pop() || parsed.hostname;
      return {
        raw: trimmed,
        displayName: slugToTitle(lastSeg),
        companyUrl: trimmed,
        isUrl: true
      };
    } catch {
      // fall through as name
    }
  }

  // 4. Organization plain-text name (e.g. "Google Gemini", "Google", etc.)
  const lower = trimmed.toLowerCase();
  const matchedCompanyUrl =
    lower === 'google gemini' || lower === 'googlegemini'
      ? DEFAULT_ISSUING_ORGANIZATION_URL
      : undefined;

  return {
    raw: trimmed,
    displayName: trimmed,
    ...(matchedCompanyUrl ? { companyUrl: matchedCompanyUrl } : {}),
    isUrl: false
  };
}

export function buildLinkedInCertificationUrl(params: {
  credentialName: string;
  issuingOrganization?: string;
  issueYear: string;
  issueMonth: string;
  certId: string;
  certUrl: string;
}): string {
  const org = parseIssuingOrganization(params.issuingOrganization);
  const query = new URLSearchParams({
    startTask: 'CERTIFICATION_NAME',
    name: params.credentialName,
    organizationName: org.displayName,
    issueYear: params.issueYear,
    issueMonth: params.issueMonth,
    certId: params.certId,
    certUrl: params.certUrl
  });

  if (org.organizationId) {
    query.set('organizationId', org.organizationId);
  }

  return `https://www.linkedin.com/profile/add?${query.toString()}`;
}
