import { FORM_INPUT, FORM_LABEL } from "@/components/dashboard/editor/form-styles";
import { fieldError as fieldErrorOf, invalidProps as invalidPropsOf } from "@/components/dashboard/editor/field-errors";

/** An external event's optional "Price from (A$)": the organiser's own price, shown as "From A$x". */
export function PriceFromField({
  externalPrice,
  setExternalPrice,
  errors,
  clearErrors,
}: {
  externalPrice: string;
  setExternalPrice: (price: string) => void;
  errors: Record<string, string>;
  clearErrors: (...keys: string[]) => void;
}) {
  const invalidProps = (key: string) => invalidPropsOf(errors, key);
  const fieldError = (name: string) => fieldErrorOf(errors, name);
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor="externalPriceFromCents" className={FORM_LABEL}>
        Price from (A$)
      </label>
      <input
        id="externalPriceFromCents"
        type="number"
        placeholder="Optional"
        inputMode="decimal"
        min={0.01}
        max={10000}
        step={0.5}
        value={externalPrice}
        onChange={(e) => {
          setExternalPrice(e.target.value);
          clearErrors("externalPriceFromCents");
        }}
        {...invalidProps("externalPriceFromCents")}
        className={FORM_INPUT}
      />
      {fieldError("externalPriceFromCents")}
    </div>
  );
}
