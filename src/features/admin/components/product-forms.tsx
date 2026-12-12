'use client';

import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useState, useTransition, type FormEvent } from 'react';
import { PRODUCT_CATEGORIES, type ProductCategory } from '@/db/schema';
import type { AdminProductDto, ProductStatus } from '@/features/admin/dto';
import { centsToDecimalString } from '@/features/admin/format';
import {
  adjustProductStockAction,
  changeProductPriceAction,
  createProductAction,
  deleteProductAction,
  updateProductAction,
  uploadProductImageAction,
} from '@/features/admin/products-actions';
import { CATEGORY_INFO } from '@/features/catalog/categories';
import { unwrapAction } from '@/lib/action-result';
import type { AppError } from '@/lib/errors';
import type { Result } from '@/lib/result';

type Feedback = { kind: 'ok' | 'error'; text: string } | null;

function useSubmit() {
  const [pending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<Feedback>(null);

  function submit<T>(run: () => Promise<Result<T, AppError>>, onOk: (value: T) => string | void): void {
    setFeedback(null);
    startTransition(async () => {
      const result = await run();
      if (!result.ok) {
        setFeedback({ kind: 'error', text: result.error.message });
        return;
      }
      const text = onOk(result.value);
      if (text) setFeedback({ kind: 'ok', text });
    });
  }

  return { pending, feedback, submit };
}

function FeedbackNote({ feedback }: { feedback: Feedback }) {
  if (!feedback) return null;
  return (
    <p role="status" className={feedback.kind === 'ok' ? 'notice-ok' : 'notice-error'}>
      {feedback.text}
    </p>
  );
}

const isCategory = (value: string): value is ProductCategory =>
  (PRODUCT_CATEGORIES as readonly string[]).includes(value);
const toStatus = (value: string): ProductStatus => (value === 'published' ? 'published' : 'draft');

function ImageField({
  current,
  onUploaded,
}: {
  current: string | null;
  onUploaded: (imageId: string) => void;
}) {
  const { pending, feedback, submit } = useSubmit();
  const [preview, setPreview] = useState<string | null>(current);

  function onChange(file: File | undefined): void {
    if (!file) return;
    const form = new FormData();
    form.set('file', file);
    submit(
      async () => unwrapAction(await uploadProductImageAction(form)),
      (uploaded) => {
        setPreview(uploaded.url);
        onUploaded(uploaded.imageId);
        return 'Imagen subida. Se aplica cuando guardás.';
      },
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <span className="label">Imagen</span>
      <div className="flex flex-wrap items-start gap-4">
        <div className="relative h-28 w-36 overflow-hidden rounded-md border border-line bg-raised">
          {preview ? <Image src={preview} alt="" fill sizes="144px" className="object-cover" /> : null}
        </div>
        <div className="flex flex-1 flex-col gap-2">
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            disabled={pending}
            aria-label="Subir imagen del agente"
            onChange={(event) => onChange(event.target.files?.[0])}
            className="field file:mr-3 file:rounded file:border-0 file:bg-raised file:px-3 file:py-1 file:text-paper"
          />
          <p className="text-xs text-muted">
            JPG, PNG o WebP de hasta 4 MB y al menos 200 × 200 px. Se vuelve a codificar en el servidor.
          </p>
          {pending ? <p className="text-xs text-muted">Subiendo…</p> : <FeedbackNote feedback={feedback} />}
        </div>
      </div>
    </div>
  );
}

function CommonFields({ product }: { product?: AdminProductDto }) {
  return (
    <>
      <div>
        <label htmlFor="product-name" className="label">
          Nombre
        </label>
        <input
          id="product-name"
          name="name"
          required
          maxLength={120}
          defaultValue={product?.name}
          className="field"
        />
      </div>
      <div>
        <label htmlFor="product-description" className="label">
          Descripción
        </label>
        <textarea
          id="product-description"
          name="description"
          required
          maxLength={2000}
          rows={6}
          defaultValue={product?.description}
          className="field"
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="product-category" className="label">
            Empresa
          </label>
          <select
            id="product-category"
            name="category"
            defaultValue={product?.category ?? PRODUCT_CATEGORIES[0]}
            className="field"
          >
            {PRODUCT_CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {CATEGORY_INFO[category].label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="product-status" className="label">
            Estado
          </label>
          <select id="product-status" name="status" defaultValue={product?.status ?? 'draft'} className="field">
            <option value="draft">Borrador (no se ve en la tienda)</option>
            <option value="published">Publicado</option>
          </select>
        </div>
      </div>
    </>
  );
}

function readCommon(form: FormData): {
  name: string;
  description: string;
  category: ProductCategory;
  status: ProductStatus;
} {
  const text = (key: string) => {
    const value = form.get(key);
    return typeof value === 'string' ? value : '';
  };
  const category = text('category');
  return {
    name: text('name'),
    description: text('description'),
    category: isCategory(category) ? category : PRODUCT_CATEGORIES[0],
    status: toStatus(text('status')),
  };
}

export function CreateProductForm() {
  const router = useRouter();
  const { pending, feedback, submit } = useSubmit();
  const [imageId, setImageId] = useState<string | null>(null);

  function onSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (!imageId) return;
    const form = new FormData(event.currentTarget);
    const price = form.get('price');
    const stock = form.get('stock');
    submit(
      async () =>
        unwrapAction(
          await createProductAction({
            ...readCommon(form),
            price: typeof price === 'string' ? price.trim() : '',
            stock: typeof stock === 'string' ? Number(stock) : Number.NaN,
            imageId,
          }),
        ),
      (created) => router.push(`/admin/productos/${created.id}`),
    );
  }

  return (
    <form onSubmit={onSubmit} className="card flex flex-col gap-5 p-6">
      <CommonFields />
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="product-price" className="label">
            Precio (ARS)
          </label>
          <input
            id="product-price"
            name="price"
            required
            inputMode="decimal"
            pattern="\d{1,7}([.,]\d{1,2})?"
            placeholder="150000,00"
            className="field"
          />
        </div>
        <div>
          <label htmlFor="product-stock" className="label">
            Stock inicial
          </label>
          <input
            id="product-stock"
            name="stock"
            type="number"
            required
            min={0}
            max={100000}
            step={1}
            defaultValue={0}
            className="field"
          />
        </div>
      </div>
      <ImageField current={null} onUploaded={setImageId} />
      <FeedbackNote feedback={feedback} />
      <div>
        <button type="submit" className="btn" disabled={pending || !imageId}>
          {pending ? 'Creando…' : 'Crear agente'}
        </button>
        {imageId ? null : <p className="mt-2 text-xs text-muted">Subí una imagen para poder crear el agente.</p>}
      </div>
    </form>
  );
}

export function UpdateProductForm({ product }: { product: AdminProductDto }) {
  const { pending, feedback, submit } = useSubmit();
  const [imageId, setImageId] = useState<string | null>(null);

  function onSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    submit(
      async () =>
        unwrapAction(
          await updateProductAction({ id: product.id, ...readCommon(form), ...(imageId ? { imageId } : {}) }),
        ),
      () => {
        setImageId(null);
        return 'Datos guardados.';
      },
    );
  }

  return (
    <form onSubmit={onSubmit} className="card flex flex-col gap-5 p-6">
      <h2 className="text-lg font-semibold">Datos</h2>
      <CommonFields product={product} />
      <ImageField current={product.imageUrl} onUploaded={setImageId} />
      <FeedbackNote feedback={feedback} />
      <div>
        <button type="submit" className="btn" disabled={pending}>
          {pending ? 'Guardando…' : 'Guardar datos'}
        </button>
      </div>
    </form>
  );
}

export function ChangePriceForm({ id, priceCents }: { id: string; priceCents: number }) {
  const { pending, feedback, submit } = useSubmit();

  function onSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const price = new FormData(event.currentTarget).get('price');
    submit(
      async () =>
        unwrapAction(await changeProductPriceAction({ id, price: typeof price === 'string' ? price.trim() : '' })),
      () => 'Precio actualizado. Los pedidos ya creados conservan el precio anterior.',
    );
  }

  return (
    <form onSubmit={onSubmit} className="card flex flex-col gap-4 p-6">
      <h2 className="text-lg font-semibold">Precio</h2>
      <div>
        <label htmlFor="price-value" className="label">
          Precio (ARS)
        </label>
        <input
          id="price-value"
          name="price"
          required
          inputMode="decimal"
          pattern="\d{1,7}([.,]\d{1,2})?"
          defaultValue={centsToDecimalString(priceCents)}
          className="field"
        />
      </div>
      <FeedbackNote feedback={feedback} />
      <div>
        <button type="submit" className="btn" disabled={pending}>
          {pending ? 'Guardando…' : 'Cambiar precio'}
        </button>
      </div>
    </form>
  );
}

export function AdjustStockForm({ id, stock }: { id: string; stock: number }) {
  const { pending, feedback, submit } = useSubmit();

  function onSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const formElement = event.currentTarget;
    const delta = new FormData(formElement).get('delta');
    submit(
      async () =>
        unwrapAction(
          await adjustProductStockAction({ id, delta: typeof delta === 'string' ? Number(delta) : Number.NaN }),
        ),
      (updated) => {
        formElement.reset();
        return `Stock actualizado: ${updated.stock} unidades.`;
      },
    );
  }

  return (
    <form onSubmit={onSubmit} className="card flex flex-col gap-4 p-6">
      <h2 className="text-lg font-semibold">Stock</h2>
      <p className="text-sm text-muted">
        Disponible hoy: <span className="font-mono text-paper">{stock}</span>. Cargá cuántas unidades sumar o
        restar (por ejemplo 5 o -2).
      </p>
      <div>
        <label htmlFor="stock-delta" className="label">
          Ajuste
        </label>
        <input
          id="stock-delta"
          name="delta"
          type="number"
          required
          min={-100000}
          max={100000}
          step={1}
          className="field"
        />
      </div>
      <FeedbackNote feedback={feedback} />
      <div>
        <button type="submit" className="btn" disabled={pending}>
          {pending ? 'Guardando…' : 'Ajustar stock'}
        </button>
      </div>
    </form>
  );
}

export function DeleteProductForm({ id }: { id: string }) {
  const { pending, feedback, submit } = useSubmit();
  const [confirming, setConfirming] = useState(false);

  // Si el borrado sale bien, la acción redirige al listado y esta promesa no llega a resolverse.
  function onDelete(): void {
    submit(
      async () => unwrapAction(await deleteProductAction({ id })),
      () => undefined,
    );
  }

  return (
    <div className="card flex flex-col gap-4 border-chili-deep/60 p-6">
      <h2 className="text-lg font-semibold">Borrar agente</h2>
      <p className="text-sm text-muted">
        Deja de verse en la tienda y en el admin. Los pedidos que lo incluyen conservan su nombre y precio.
      </p>
      <FeedbackNote feedback={feedback} />
      <div className="flex flex-wrap gap-3">
        {confirming ? (
          <>
            <button type="button" className="btn-danger" disabled={pending} onClick={onDelete}>
              {pending ? 'Borrando…' : 'Sí, borrar'}
            </button>
            <button type="button" className="btn-ghost" disabled={pending} onClick={() => setConfirming(false)}>
              Cancelar
            </button>
          </>
        ) : (
          <button type="button" className="btn-danger" onClick={() => setConfirming(true)}>
            Borrar agente
          </button>
        )}
      </div>
    </div>
  );
}
