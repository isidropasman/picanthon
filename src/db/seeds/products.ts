import { products, type ProductCategory } from '@/db/schema';
import type { Db } from '@/db/client';

export type SeedProduct = {
  id: string;
  slug: string;
  name: string;
  description: string;
  priceCents: number;
  stock: number;
  category: ProductCategory;
  status: 'draft' | 'published';
};

const ars = (pesos: number) => pesos * 100;

export const SEED_PRODUCTS: SeedProduct[] = [
  {
    id: 'a1000000-0000-4000-8000-000000000001',
    slug: 'faraday-triager',
    name: 'Triager',
    description:
      'Prioriza tus vulnerabilidades antes que el atacante. Ingiere hallazgos de más de cien escáneres, deduplica y ordena por explotabilidad real, no por CVSS a secas. Cuando termina, abre el ticket para quien lo tiene que arreglar, con la evidencia y el paso a paso para reproducirlo.',
    priceCents: ars(320_000),
    stock: 12,
    category: 'faraday',
    status: 'published',
  },
  {
    id: 'a1000000-0000-4000-8000-000000000002',
    slug: 'faraday-recon-continuo',
    name: 'Recon Continuo',
    description:
      'Tu superficie de ataque, vigilada todo el día. Descubre activos expuestos que nadie recordaba haber publicado y vuelve a probar después de cada deploy. Cuando alguien marca un hallazgo como resuelto, confirma si el fix de verdad lo cerró.',
    priceCents: ars(280_000),
    stock: 8,
    category: 'faraday',
    status: 'published',
  },
  {
    id: 'a1000000-0000-4000-8000-000000000003',
    slug: 'safe-u-coach-de-riesgo-humano',
    name: 'Coach de Riesgo Humano',
    description:
      'Entrena a tu equipo con los engaños que de verdad recibe. Arma simulaciones de phishing a medida de cada área y manda una microcapacitación de dos minutos a quien cae. Al cierre del mes entrega un puntaje de riesgo por área para saber dónde insistir.',
    priceCents: ars(190_000),
    stock: 20,
    category: 'safe-u',
    status: 'published',
  },
  {
    id: 'a1000000-0000-4000-8000-000000000004',
    slug: 'safe-u-cuantificador-de-riesgo',
    name: 'Cuantificador de Riesgo',
    description:
      'El ciber-riesgo en pesos, listo para el directorio. Traduce escenarios de incidente a pérdida esperada, con rangos y supuestos a la vista. Después ordena los controles por retorno, para que el presupuesto vaya primero a lo que más riesgo baja.',
    priceCents: ars(260_000),
    stock: 1,
    category: 'safe-u',
    status: 'published',
  },
  {
    id: 'a1000000-0000-4000-8000-000000000005',
    slug: 'talo-pay-conciliador',
    name: 'Conciliador',
    description:
      'Cada transferencia con su pedido. Cruza las transferencias entrantes con las órdenes abiertas y detecta pagos parciales, duplicados o con el monto equivocado. A última hora cierra la caja del día y deja anotado lo que quedó sin asignar.',
    priceCents: ars(150_000),
    stock: 15,
    category: 'talo-pay',
    status: 'published',
  },
  {
    id: 'a1000000-0000-4000-8000-000000000006',
    slug: 'talo-pay-cobrador',
    name: 'Cobrador',
    description:
      'Cobrá por transferencia sin perseguir a nadie. Genera un alias por pedido, así cada pago llega identificado desde el origen. Recuerda los vencimientos con un mensaje amable y confirma el pago al instante cuando entra la plata.',
    priceCents: ars(120_000),
    stock: 25,
    category: 'talo-pay',
    status: 'published',
  },
  {
    id: 'a1000000-0000-4000-8000-000000000007',
    slug: 'fardo-vigia-de-marca',
    name: 'Vigía de Marca',
    description:
      'Qué dicen ChatGPT, Gemini y Claude de tu marca. Monitorea todos los días las respuestas de los motores de IA a las preguntas que hacen tus clientes. Mide presencia y tono frente a tus competidores y avisa cuando algo cambia.',
    priceCents: ars(140_000),
    stock: 10,
    category: 'fardo',
    status: 'published',
  },
  {
    id: 'a1000000-0000-4000-8000-000000000008',
    slug: 'fardo-optimizador-de-respuestas',
    name: 'Optimizador de Respuestas',
    description:
      'Que la IA te recomiende a vos. Encuentra los temas donde tu marca no aparece o aparece mal descripta. Para cada uno propone el contenido concreto que hay que publicar y vuelve a medir a las dos semanas.',
    priceCents: ars(170_000),
    stock: 0,
    category: 'fardo',
    status: 'published',
  },
  {
    id: 'a1000000-0000-4000-8000-000000000009',
    slug: 'picante-scout-de-founders',
    name: 'Scout de Founders',
    description:
      'Lee cien postulaciones y te marca las diez que importan. Resume cada equipo en cinco líneas y contrasta lo que dicen con lo que ya construyeron. Las dudas que le quedan te las deja escritas como preguntas para la entrevista.',
    priceCents: ars(95_000),
    stock: 18,
    category: 'picante',
    status: 'published',
  },
  {
    id: 'a1000000-0000-4000-8000-000000000010',
    slug: 'picante-sparring-de-pitch',
    name: 'Sparring de Pitch',
    description:
      'Te hace las preguntas incómodas antes que el inversor. Lee tu deck y arma una ronda de objeciones sobre mercado, números y equipo. Al final te devuelve las tres respuestas más flojas para que las ensayes de nuevo.',
    priceCents: ars(65_000),
    stock: 30,
    category: 'picante',
    status: 'published',
  },
  {
    id: 'a1000000-0000-4000-8000-000000000011',
    slug: 'faraday-redactor-de-informes',
    name: 'Redactor de Informes',
    description:
      'El informe del pentest, escrito mientras todavía te acordás de todo. Toma los hallazgos validados y arma dos versiones: una ejecutiva de una página para quien decide el presupuesto y otra técnica con evidencia, impacto y remediación para quien arregla. Mantiene el mismo criterio de severidad de punta a punta.',
    priceCents: ars(175_000),
    stock: 14,
    category: 'faraday',
    status: 'published',
  },
  {
    id: 'a1000000-0000-4000-8000-000000000012',
    slug: 'safe-u-auditor-de-terceros',
    name: 'Auditor de Terceros',
    description:
      'Sabé cuánto riesgo te suma cada proveedor. Lee los cuestionarios de seguridad que te devuelven, los contrasta con lo que el proveedor expone públicamente y marca las respuestas que no cierran. Te deja un ranking de terceros por exposición y las tres preguntas que conviene repreguntar.',
    priceCents: ars(215_000),
    stock: 9,
    category: 'safe-u',
    status: 'published',
  },
  {
    id: 'a1000000-0000-4000-8000-000000000013',
    slug: 'faraday-cazador-de-secretos',
    name: 'Cazador de Secretos',
    description:
      'Encuentra credenciales olvidadas en repos, logs y tickets. Todavía en preparación: este agente no está publicado.',
    priceCents: ars(210_000),
    stock: 5,
    category: 'faraday',
    status: 'draft',
  },
];

// El check products_image_url_shape solo admite assets propios bajo /products/.
export const seedImageUrl = (slug: string) => `/products/${slug}.webp`;

export async function seedProducts(db: Db): Promise<number> {
  const base = Date.now();
  const inserted = await db
    .insert(products)
    .values(
      SEED_PRODUCTS.map((p, i) => ({
        id: p.id,
        name: p.name,
        description: p.description,
        priceCents: p.priceCents,
        stock: p.stock,
        category: p.category,
        imageUrl: seedImageUrl(p.slug),
        status: p.status,
        // Escalonado para que el orden "recientes" sea estable y siga el orden del seed.
        createdAt: new Date(base - i * 60_000),
      })),
    )
    .onConflictDoNothing({ target: products.id })
    .returning({ id: products.id });
  return inserted.length;
}
