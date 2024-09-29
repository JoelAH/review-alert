import { HTTPCODES } from "@libs/models/codes";
import { Profile, ProfileModel } from "@libs/models/profile";

export type UpdateProps = {
    updatedIds: string[]
}

export async function update(body: UpdateProps): Promise<{ success: boolean }> {

    

    return { success: true }
}
