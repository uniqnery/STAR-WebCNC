// Star-WebCNC Server Configuration

export const config = {
  // Server
  port: parseInt(process.env.PORT || '3000', 10),
  nodeEnv: process.env.NODE_ENV || 'development',

  // Database
  databaseUrl: process.env.DATABASE_URL || 'postgresql://starwebcnc:starwebcnc123@localhost:5432/starwebcnc',

  // Redis
  redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',

  // MQTT
  mqttBrokerUrl: process.env.MQTT_BROKER_URL || 'mqtt://localhost:1883',

  // JWT
  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET || 'dev-access-secret-change-in-production',
    refreshSecret: process.env.JWT_REFRESH_SECRET || 'dev-refresh-secret-change-in-production',
    accessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '8h',
    refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '30d',
  },

  // CORS
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',

  // Web Push (VAPID)
  vapid: {
    publicKey: process.env.VAPID_PUBLIC_KEY || '',
    privateKey: process.env.VAPID_PRIVATE_KEY || '',
    // 애플 푸시는 .local 같은 내부 주소를 거부(BadJwtToken)하므로 일반 도메인 형식을 쓴다.
    subject: process.env.VAPID_SUBJECT || 'mailto:noreply@example.com',
  },

  // Cookie
  cookie: {
    secure: process.env.COOKIE_SECURE === 'false' ? false : process.env.NODE_ENV === 'production',
    httpOnly: true,
    sameSite: 'lax' as const,
    refreshTokenName: process.env.NODE_ENV === 'development' ? (process.env.DEV_REFRESH_COOKIE_NAME || 'refresh_token') : 'refresh_token',
    maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days in ms
  },
};

export default config;
