export interface SiteConfig {
  siteUrl: string;
  brandName: string;
  githubOwner: string;
  githubRepo: string;
  githubUrl: string;
  releasesUrl: string;
  securityPolicyUrl: string;
  licenseUrl: string;
  latestReleaseApiUrl: string;
  repoApiUrl: string;
  latestDownloadFallbackUrl: string;
  fallbackVersion: string;
  installerAssetSuffix: string;
}

export interface ReleaseInfo {
  version: string;
  downloadUrl: string;
  releasePageUrl: string;
  starsCount: number | null;
}

const GITHUB_OWNER = 'karsney';
const GITHUB_REPO = 'kordon';
const GITHUB_BASE = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}`;

export const SITE_CONFIG: SiteConfig = {
  siteUrl: 'https://kordon.karzni.com',
  brandName: 'Kordon',
  githubOwner: GITHUB_OWNER,
  githubRepo: GITHUB_REPO,
  githubUrl: GITHUB_BASE,
  releasesUrl: `${GITHUB_BASE}/releases`,
  securityPolicyUrl: `${GITHUB_BASE}/blob/main/SECURITY.md`,
  licenseUrl: `${GITHUB_BASE}/blob/main/LICENSE`,
  latestReleaseApiUrl: `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`,
  repoApiUrl: `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}`,
  latestDownloadFallbackUrl: `${GITHUB_BASE}/releases/latest`,
  fallbackVersion: '1.3.1',
  installerAssetSuffix: '_x64-setup.exe',
};

function sanitizeVersion(tagName: unknown, fallback: string): string {
  if (typeof tagName !== 'string') return fallback;
  const cleaned = tagName.trim().replace(/^v/i, '');
  return /^\d+\.\d+\.\d+$/.test(cleaned) ? cleaned : fallback;
}

interface GitHubAsset {
  name?: string;
  browser_download_url?: string;
}

interface GitHubReleasePayload {
  tag_name?: string;
  html_url?: string;
  assets?: GitHubAsset[];
}

export function getFallbackReleaseInfo(): ReleaseInfo {
  const version = SITE_CONFIG.fallbackVersion;
  return {
    version,
    downloadUrl: SITE_CONFIG.latestDownloadFallbackUrl,
    releasePageUrl: SITE_CONFIG.latestDownloadFallbackUrl,
    starsCount: null,
  };
}

export async function fetchLatestRelease(timeoutMs = 3500): Promise<ReleaseInfo> {
  const fallback = getFallbackReleaseInfo();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
    };

    const [releaseRes, repoRes] = await Promise.allSettled([
      fetch(SITE_CONFIG.latestReleaseApiUrl, { headers, signal: controller.signal }),
      fetch(SITE_CONFIG.repoApiUrl, { headers, signal: controller.signal }),
    ]);

    let version = fallback.version;
    let downloadUrl = fallback.downloadUrl;
    let releasePageUrl = fallback.releasePageUrl;
    let starsCount: number | null = null;

    if (releaseRes.status === 'fulfilled' && releaseRes.value.ok) {
      const data = (await releaseRes.value.json()) as GitHubReleasePayload;
      version = sanitizeVersion(data.tag_name, fallback.version);
      if (typeof data.html_url === 'string' && data.html_url.startsWith('https://')) {
        releasePageUrl = data.html_url;
      }
      const exeAsset = Array.isArray(data.assets)
        ? data.assets.find(
            (asset) =>
              typeof asset.name === 'string' &&
              asset.name.endsWith(SITE_CONFIG.installerAssetSuffix) &&
              typeof asset.browser_download_url === 'string' &&
              asset.browser_download_url.startsWith('https://')
          )
        : undefined;
      if (exeAsset?.browser_download_url) {
        downloadUrl = exeAsset.browser_download_url;
      } else {
        downloadUrl = SITE_CONFIG.latestDownloadFallbackUrl;
      }
    }

    if (repoRes.status === 'fulfilled' && repoRes.value.ok) {
      const repoData = (await repoRes.value.json()) as { stargazers_count?: unknown };
      if (typeof repoData.stargazers_count === 'number' && Number.isFinite(repoData.stargazers_count)) {
        starsCount = repoData.stargazers_count;
      }
    }

    return {
      version,
      downloadUrl,
      releasePageUrl,
      starsCount,
    };
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}
