import { Input } from '@codegouvfr/react-dsfr/Input';
import { useMediaQuery } from '@mui/material';
import { FactoryOpts } from 'imask';
import { Ref, useEffect } from 'react';
import { ControllerRenderProps } from 'react-hook-form';
import { useIMask } from 'react-imask';

// Can be used directly with `xxx.format(value)`
export const sacdIdMask: FactoryOpts = {
  mask: '0000-0000-0000-0000-0000-0000-0000-0000',
  definitions: {
    '0': /[0-9a-fA-F]/,
  },
  overwrite: 'shift',
};

// No way with generics on `ControllerRenderProps<A, B>` to allow any property name, so overriding their type with missing differences
interface SubformType extends ControllerRenderProps<any, any> {
  value: string | null;
}

interface UseSacdIdInputProps extends Pick<SubformType, 'onChange'> {
  defaultValue: SubformType['value'];
}

export function useSacdIdInput({ defaultValue, onChange }: UseSacdIdInputProps) {
  const { ref: inputRef, setUnmaskedValue } = useIMask(sacdIdMask, {
    onAccept: (maskedValue, mask, event) => {
      // Keep the hyphens: SACD identifiers are delivered in hyphenated groups of 4
      onChange(maskedValue);
    },
  });

  // The following is needed to synchronize "form state" into the masked input in case a `reset()` is used
  useEffect(() => {
    // Passing an empty string as mask when null does not trigger the onChange from `null` to empty string, which is good
    setUnmaskedValue((defaultValue ?? '').replaceAll('-', ''));
  }, [defaultValue, setUnmaskedValue]);

  return { inputRef: inputRef };
}

interface SacdIdInputProps extends SubformType {
  label: string;
  errorMessage?: string;
}

export function SacdIdInput(props: SacdIdInputProps) {
  const { inputRef: maskInputRef } = useSacdIdInput({
    defaultValue: props.value,
    onChange: props.onChange,
  });

  // Aligned with the DSFR `md` breakpoint (768px): below it, the field sits in a 6/12 column,
  // above it in a 3/12 column, hence the different relative widths.
  const isMobile = useMediaQuery('(max-width: 767px)');

  return (
    <Input
      label={props.label}
      disabled={props.disabled}
      state={!!props.errorMessage ? 'error' : undefined}
      stateRelatedMessage={props.errorMessage}
      nativeInputProps={{
        ref: maskInputRef as Ref<HTMLInputElement> | undefined,
        placeholder: 'AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GGGG-HHHH',
        onChange: props.onChange,
        onBlur: props.onBlur,
      }}
      style={{ width: isMobile ? '210%' : '170%' }}
    />
  );
}
