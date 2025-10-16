const { google } = require('googleapis');
const fs = require('fs');
const path = require('path');

const TOKEN_PATH = path.join(__dirname, '..', 'tokens.json');

function createOAuthClient() {
    const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
    const redirectUri = process.env.GOOGLE_OAUTH_REDIRECT || 'http://localhost:3000/oauth2/callback';
    if (!clientId || !clientSecret) {
        throw new Error('Missing OAuth client configuration');
    }
    return new google.auth.OAuth2(clientId, clientSecret, redirectUri);
}

function hasTokens() {
    try {
        const stat = fs.statSync(TOKEN_PATH);
        return stat.size > 0;
    } catch {
        return false;
    }
}

function loadTokens() {
    if (!hasTokens()) return null;
    const raw = fs.readFileSync(TOKEN_PATH, 'utf-8');
    return JSON.parse(raw);
}

function saveTokens(tokens) {
    fs.writeFileSync(TOKEN_PATH, JSON.stringify(tokens, null, 2), 'utf-8');
}

function getAuthUrl() {
    const oauth2Client = createOAuthClient();
    const scopes = ['https://www.googleapis.com/auth/drive.file'];
    return oauth2Client.generateAuthUrl({ access_type: 'offline', scope: scopes, prompt: 'consent' });
}

async function setTokensFromCode(code) {
    const oauth2Client = createOAuthClient();
    const { tokens } = await oauth2Client.getToken(code);
    saveTokens(tokens);
    return tokens;
}

function getDrive() {
    const oauth2Client = createOAuthClient();
    const tokens = loadTokens();
    if (!tokens) {
        throw new Error('No OAuth tokens stored');
    }
    oauth2Client.setCredentials(tokens);
    return google.drive({ version: 'v3', auth: oauth2Client });
}

module.exports = {
    hasTokens,
    getAuthUrl,
    setTokensFromCode,
    getDrive
};



