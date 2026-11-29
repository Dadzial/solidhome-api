import { config } from '../../../config';
import { IWeather } from '../../models/air/weather.model';
import { IWeatherForecast, IWeatherForecastItem } from '../../models/air/weather-forecast.model';
import logger from '../../../utils/logger';
import SseService from '../sse/sse.service';

/** Czas życia danych pogodowych w pamięci podręcznej (10 minut). */
const CACHE_TTL_MS = 10 * 60 * 1000;

/** Czas życia prognozy pogody w pamięci podręcznej (30 minut). */
const FORECAST_CACHE_TTL_MS = 30 * 60 * 1000;

/**
 * @class WeatherService
 * @description Serwis zarządzający danymi o pogodzie w systemie SolidHome.
 */
class WeatherService {
  /** Zapisane dane pogodowe w pamięci podręcznej. */
  private cachedWeather: IWeather | null = null;

  /** Zapisane dane prognozy pogody w pamięci podręcznej. */
  private cachedForecast: IWeatherForecast | null = null;

  /** Znacznik czasu ostatniego pobrania danych pogodowych. */
  private cachedAt = 0;

  /** Znacznik czasu ostatniego pobrania prognozy pogody. */
  private cachedForecastAt = 0;

  /** Uchwyt cyklicznego interwału rozgłaszania danych pogodowych przez SSE */
  private broadcastInterval: NodeJS.Timeout | null = null;

  /**
   * @constructor
   * @param sseService - Opcjonalny serwis odpowiedzialny za obsługę Server-Sent Events.
   * @param broadcastIntervalMs - Interwał cyklicznego rozgłaszania danych pogodowych w ms (domyślnie 10 minut).
   */
  constructor(
    private sseService?: SseService,
    broadcastIntervalMs = CACHE_TTL_MS,
  ) {
    this.startPeriodicBroadcast(broadcastIntervalMs);
  }

  /**
   * Uruchamia cykliczny broadcast danych pogodowych przez SSE.
   *
   * @private
   * @param intervalMs - Czas pomiędzy kolejnymi rozgłoszeniami w milisekundach.
   * @returns {void}
   */
  private startPeriodicBroadcast(intervalMs: number): void {
    if (!this.sseService) {
      return;
    }

    this.broadcastInterval = setInterval(() => {
      void this.broadcastWeather();
    }, intervalMs);

    if (this.broadcastInterval?.unref) {
      this.broadcastInterval.unref();
    }
  }

  /**
   * Zatrzymuje cykliczny interwał rozgłaszania danych pogodowych przez SSE.
   *
   * @returns {void}
   */
  public stopPeriodicBroadcast(): void {
    if (this.broadcastInterval) {
      clearInterval(this.broadcastInterval);
      this.broadcastInterval = null;
    }
  }

  /**
   * Pobiera bieżące dane pogodowe i prognozę, a następnie rozgłasza je przez SSE,
   * jeśli istnieje co najmniej jedna aktywna sesja SSE.
   *
   * @returns {Promise<void>}
   */
  public async broadcastWeather(): Promise<void> {
    if (!this.sseService || this.sseService.activeSessionsCount === 0) {
      return;
    }

    try {
      const [current, forecast] = await Promise.all([
        this.getCurrentWeather('en', true),
        this.getWeatherForecast('en'),
      ]);

      this.sseService.broadcast('air', 'weather_updated', {
        current,
        forecast,
      });
      logger.info('Broadcasted weather update via SSE');
    } catch (error) {
      logger.error('Error broadcasting weather update via SSE:', error);
    }
  }

  /**
   * Pobiera aktualne dane pogodowe dla domyślnego miasta z serwisu OpenWeatherMap.
   *
   * @param lang - Kod języka opisów pogody ('pl' | 'en').
   * @param forceRefresh - Wymuszenie pominięcia pamięci podręcznej i pobrania świeżych danych.
   * @returns {Promise<IWeather>} Zwraca aktualne dane pogodowe dla domyślnego miasta.
   * @throws {Error} W przypadku braku klucza API lub błędu w odpowiedzi z OpenWeatherMap.
   */
  public async getCurrentWeather(
    lang: 'pl' | 'en' = 'en',
    forceRefresh = false,
  ): Promise<IWeather> {
    const now = Date.now();

    if (!forceRefresh && this.cachedWeather && now - this.cachedAt < CACHE_TTL_MS) {
      return this.cachedWeather;
    }

    const apiKey = config.openWeatherMapApiKey;
    if (!apiKey) {
      throw new Error('OPENWEATHERMAP_API_KEY is not configured');
    }

    const defaultCity = config.defaultCity;
    if (!defaultCity) {
      throw new Error('DEFAULT_CITY is not configured');
    }

    const url = new URL('https://api.openweathermap.org/data/2.5/weather');
    url.searchParams.set('q', defaultCity);
    url.searchParams.set('appid', apiKey);
    url.searchParams.set('units', 'metric');
    url.searchParams.set('lang', lang);

    const response = await fetch(url.toString());

    if (!response.ok) {
      const errorText = await response.text();
      logger.error(`OpenWeatherMap API error (${response.status}): ${errorText}`);
      throw new Error(`OpenWeatherMap API responded with status ${response.status}`);
    }

    const rawData = await response.json();

    const weather: IWeather = {
      temperature: Number(rawData.main.temp.toFixed(1)),
      feelsLike: Number(rawData.main.feels_like.toFixed(1)),
      humidity: rawData.main.humidity,
      pressure: rawData.main.pressure,
      windSpeed: Number(((rawData.wind?.speed ?? 0) * 3.6).toFixed(1)),
      clouds: rawData.clouds?.all ?? 0,
      condition: rawData.weather?.[0]?.main ?? '',
      description: rawData.weather?.[0]?.description ?? '',
      icon: rawData.weather?.[0]?.icon ?? '',
      updatedAt: new Date().toISOString(),
    };

    this.cachedWeather = weather;
    this.cachedAt = now;

    return weather;
  }

  /**
   * Pobiera prognozę pogody co 3 godziny (najbliższe 24h) dla domyślnego miasta z OpenWeatherMap.
   *
   * @param lang - Kod języka opisów pogody ('pl' | 'en').
   * @param forceRefresh - Wymuszenie pominięcia pamięci podręcznej i pobrania świeżych danych.
   * @returns {Promise<IWeatherForecast>}
   * @throws {Error} W przypadku braku konfiguracji lub błędu z OpenWeatherMap.
   */
  public async getWeatherForecast(
    lang: 'pl' | 'en' = 'en',
    forceRefresh = false,
  ): Promise<IWeatherForecast> {
    const now = Date.now();

    if (
      !forceRefresh &&
      this.cachedForecast &&
      now - this.cachedForecastAt < FORECAST_CACHE_TTL_MS
    ) {
      return this.cachedForecast;
    }

    const apiKey = config.openWeatherMapApiKey;
    if (!apiKey) {
      throw new Error('OPENWEATHERMAP_API_KEY is not configured');
    }

    const defaultCity = config.defaultCity;
    if (!defaultCity) {
      throw new Error('DEFAULT_CITY is not configured');
    }

    const url = new URL('https://api.openweathermap.org/data/2.5/forecast');
    url.searchParams.set('q', defaultCity);
    url.searchParams.set('appid', apiKey);
    url.searchParams.set('units', 'metric');
    url.searchParams.set('lang', lang);
    url.searchParams.set('cnt', '4');

    const response = await fetch(url.toString());

    if (!response.ok) {
      const errorText = await response.text();
      logger.error(`OpenWeatherMap Forecast API error (${response.status}): ${errorText}`);
      throw new Error(`OpenWeatherMap Forecast API responded with status ${response.status}`);
    }

    const rawData = await response.json();

    const items: IWeatherForecastItem[] = (rawData.list ?? []).map((item: any) => ({
      timestamp: item.dt,
      dateTime: item.dt_txt,
      temperature: Number(item.main.temp.toFixed(1)),
      condition: item.weather?.[0]?.main ?? '',
      icon: item.weather?.[0]?.icon ?? '',
    }));

    const forecast: IWeatherForecast = {
      items,
      updatedAt: new Date().toISOString(),
    };

    this.cachedForecast = forecast;
    this.cachedForecastAt = now;

    return forecast;
  }
}
export default WeatherService;
