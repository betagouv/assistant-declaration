import { Meta, StoryFn } from '@storybook/nextjs';
import { expect, userEvent, within } from 'storybook/test';

import { StoryHelperFactory } from '@ad/.storybook/helpers';
import { SacdIdInput } from '@ad/src/components/SacdIdField';

type ComponentType = typeof SacdIdInput;
const { generateMetaDefault, prepareStory } = StoryHelperFactory<ComponentType>();

export default {
  title: 'Components/SacdIdInput',
  component: SacdIdInput,
  ...generateMetaDefault({
    parameters: {
      testRunner: {
        disable: false,
      },
    },
  }),
} as Meta<ComponentType>;

const Template: StoryFn<ComponentType> = (args) => {
  return <SacdIdInput {...args} />;
};

// Story 1: Accepts a 32-character hex string
const ValidHexStory = Template.bind({});
ValidHexStory.args = {
  label: 'Identifiant SACD',
  name: 'sacdId',
  value: null,
  onChange: () => {},
  onBlur: () => {},
};
ValidHexStory.play = async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  const input = (await canvas.findByLabelText('Identifiant SACD')) as HTMLInputElement;
  await userEvent.type(input, 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4');
  expect(input.value).toBe('a1b2-c3d4-e5f6-a1b2-c3d4-e5f6-a1b2-c3d4');
};

export const ValidHex = prepareStory(ValidHexStory);

// Story 2: Rejects non-hexadecimal characters
const InvalidCharsStory = Template.bind({});
InvalidCharsStory.args = {
  label: 'Identifiant SACD',
  name: 'sacdId',
  value: null,
  onChange: () => {},
  onBlur: () => {},
};
InvalidCharsStory.play = async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  const input = (await canvas.findByLabelText('Identifiant SACD')) as HTMLInputElement;
  await userEvent.type(input, 'xyz');
  expect(input.value).not.toBe('xyz');
  expect(input.value).toBe('');
};

export const InvalidChars = prepareStory(InvalidCharsStory);

// Story 3: Limits input to 32 characters
const MaxLengthStory = Template.bind({});
MaxLengthStory.args = {
  label: 'Identifiant SACD',
  name: 'sacdId',
  value: null,
  onChange: () => {},
  onBlur: () => {},
};
MaxLengthStory.play = async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  const input = (await canvas.findByLabelText('Identifiant SACD')) as HTMLInputElement;
  await userEvent.type(input, 'a'.repeat(33));
  expect(input.value).toBe('aaaa-aaaa-aaaa-aaaa-aaaa-aaaa-aaaa-aaaa');
};

export const MaxLength = prepareStory(MaxLengthStory);

// Story 4: Shows error state when errorMessage is provided
const ErrorStateStory = Template.bind({});
ErrorStateStory.args = {
  label: 'Identifiant SACD',
  name: 'sacdId',
  value: null,
  onChange: () => {},
  onBlur: () => {},
  errorMessage: 'Format invalide',
};
ErrorStateStory.play = async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  const errorMessage = await canvas.findByText('Format invalide');
  expect(errorMessage).toBeInTheDocument();
};

export const ErrorState = prepareStory(ErrorStateStory);
